#!/usr/bin/env python3
"""End-to-end verification suite for WaitGrade against local Workers.

Checks HTTP status, legacy alias 301 redirects, removed 404 routes, ETag
revalidation, Edge SVG badges, zero console errors, 390px mobile overflow,
Home Trip/Station tabs, Explore busiest-10 & region filters, Station UN/LOCODE
codes & through-line spines, Location pages, and Trip wait-colored charts.
"""

from __future__ import annotations

import collections.abc
import http.client
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree

from playwright import sync_api

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
_AXE_PATH = _REPO_ROOT / "node_modules" / "axe-core" / "axe.min.js"
_PORT = int(os.environ.get("WAITGRADE_E2E_PORT", "8788"))
_BASE_URL = os.environ.get("WAITGRADE_BASE_URL", f"http://127.0.0.1:{_PORT}")
_AUTO_SPAWN = os.environ.get("WAITGRADE_AUTO_SPAWN", "1") == "1"
_CANONICAL_ID_RE = re.compile(r"^[0-9a-hjkmnp-tv-z]{26}$")


def _load_compiled_resolvers() -> tuple[
    dict[str, str], dict[str, str], dict[str, str]
]:
    """Loads station, agency, and line alias->UUID maps from compiled v1 data.

    Returns:
        Tuple of `(station_map, agency_map, line_map)` keyed by lowercase
        canonical IDs and legacy aliases.
    """
    data_dir = _REPO_ROOT / "public" / "data" / "v1"
    idx = json.loads((data_dir / "index.json").read_text(encoding="utf-8"))
    entity_idx = json.loads(
        (data_dir / "entity-index.json").read_text(encoding="utf-8")
    )
    station_map: dict[str, str] = {}
    for st in idx.get("stations", []):
        slug = str(st["slug"]).lower()
        station_map[slug] = slug
        if st.get("code"):
            station_map[str(st["code"]).lower()] = slug
        for alias in st.get("aliases") or []:
            station_map[str(alias).lower()] = slug
    agency_map: dict[str, str] = {
        k.lower(): v for k, v in (entity_idx.get("agencyAliases") or {}).items()
    }
    for eid, entry in (entity_idx.get("agencies") or {}).items():
        agency_map[eid.lower()] = eid
        if entry.get("feedId"):
            agency_map[str(entry["feedId"]).lower()] = eid
    line_map: dict[str, str] = {
        k.lower(): v for k, v in (entity_idx.get("lineAliases") or {}).items()
    }
    for eid, entry in (entity_idx.get("lines") or {}).items():
        line_map[eid.lower()] = eid
        if entry.get("feedId") and entry.get("lineSlug"):
            line_map[f"{entry['feedId']}/{entry['lineSlug']}".lower()] = eid
    return station_map, agency_map, line_map


def fetch(
    url: str,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    """Fetches a URL and returns its status, lowercase headers, and body.

    Args:
        url: Target URL to request.
        headers: Optional HTTP request headers.

    Returns:
        Tuple of HTTP status code, lowercase header map, and response bytes.
    """
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, hdrs, resp.read()
    except urllib.error.HTTPError as err:
        hdrs = (
            {k.lower(): v for k, v in err.headers.items()}
            if err.headers
            else {}
        )
        return err.code, hdrs, err.read()


def fetch_no_redirect(
    url: str,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str]]:
    """Sends a GET request without following HTTP redirects.

    Args:
        url: Target URL to request.
        headers: Optional HTTP request headers.

    Returns:
        Tuple of HTTP status code and lowercase response header map.
    """
    parsed = urllib.parse.urlsplit(url)
    conn = http.client.HTTPConnection(parsed.netloc, timeout=15)
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"
    try:
        conn.request("GET", path, headers=headers or {})
        resp = conn.getresponse()
        resp.read()
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        return resp.status, hdrs
    finally:
        conn.close()


_R2_SEED_SCRIPT = r"""
(async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join, relative } = await import('node:path');
  const { getPlatformProxy } = await import('wrangler');

  const [configPath, persistPath, dataDir] = process.argv.slice(1);
  if (!configPath || !persistPath || !dataDir) {
    throw new Error('Usage: seed <configPath> <persistPath> <dataDir>');
  }

  function collectFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...collectFiles(full));
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
    return out;
  }

  const proxy = await getPlatformProxy({
    configPath,
    remoteBindings: false,
    persist: { path: persistPath },
  });

  try {
    const bucket = proxy.env.DATA_BUCKET;
    if (!bucket) {
      throw new Error('Missing DATA_BUCKET binding in wrangler config');
    }
    const files = collectFiles(dataDir);
    let cursor = 0;
    const workers = Math.min(16, Math.max(1, files.length));
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (cursor < files.length) {
          const abs = files[cursor++];
          const rel = relative(dataDir, abs).replace(/\\/g, '/');
          const contentType = rel.endsWith('.bin')
            ? 'application/octet-stream'
            : 'application/json';
          await bucket.put(`v1/${rel}`, readFileSync(abs), {
            httpMetadata: { contentType },
          });
        }
      }),
    );
    console.log(`[e2e] Seeded ${files.length} R2 objects in ${persistPath}`);
  } finally {
    await proxy.dispose();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
"""


def _seed_local_r2(
    wrangler_cfg: pathlib.Path,
    persist_dir: pathlib.Path,
    data_dir: pathlib.Path,
) -> None:
    """Populates Miniflare's local R2 storage before starting wrangler dev.

    Args:
        wrangler_cfg: Path to the built Wrangler configuration JSON file.
        persist_dir: Temporary directory passed to `wrangler dev --persist-to`.
        data_dir: Local snapshot directory (`v1/`) to upload under `v1/*`.
    """
    subprocess.run(
        [
            "node",
            "-e",
            _R2_SEED_SCRIPT,
            str(wrangler_cfg),
            str(persist_dir / "v3"),
            str(data_dir),
        ],
        cwd=str(_REPO_ROOT),
        check=True,
    )


def wait_for_server(base_url: str, timeout_s: float = 35.0) -> None:
    """Polls the local server health endpoint until it responds or times out.

    Args:
        base_url: Base origin of the running local server.
        timeout_s: Maximum seconds to wait before raising a RuntimeError.

    Raises:
        RuntimeError: If the health check does not return HTTP 200 in time.
    """
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            code, _, body = fetch(f"{base_url}/api/v1/health")
            if code == 200 and b"ok" in body:
                return
        except (
            urllib.error.URLError,
            http.client.HTTPException,
            TimeoutError,
            OSError,
        ):
            pass
        time.sleep(0.5)
    raise RuntimeError(
        f"Timed out waiting for local wrangler server at {base_url}"
    )


def run_http_smoke(base_url: str) -> None:
    """Runs HTTP status, redirect, 404, ETag, JSON, and SVG endpoint checks.

    Args:
        base_url: Base origin of the running WaitGrade server.
    """
    for legacy_path in ("/sources", "/sources/"):
        redir_code, redir_hdrs = fetch_no_redirect(f"{base_url}{legacy_path}")
        assert redir_code == 301, (
            f"Expected 301 on {legacy_path}, got {redir_code}"
        )
        loc = redir_hdrs.get("location", "")
        assert loc.endswith("/agencies"), (
            f"Expected Location ending with /agencies for {legacy_path}, "
            f"got {loc!r}"
        )

    for legacy_loc, expected_target in (
        ("/location/oakland-ca", "/location/usoak"),
        ("/location/saint-j-r-me-qc", "/location/casjr"),
    ):
        redir_code, redir_hdrs = fetch_no_redirect(f"{base_url}{legacy_loc}")
        assert redir_code == 301, (
            f"Expected 301 on {legacy_loc}, got {redir_code}"
        )
        loc = redir_hdrs.get("location", "")
        assert loc.endswith(expected_target), (
            f"Expected Location ending with {expected_target} for "
            f"{legacy_loc}, got {loc!r}"
        )

    for omitted_loc in ("/location/usamr", "/location/united-states"):
        code, _hdrs, _body = fetch(f"{base_url}{omitted_loc}")
        assert code == 404, f"Expected 404 on {omitted_loc}, got {code}"

    sjr_code, _sjr_hdrs, sjr_body = fetch(f"{base_url}/location/casjr")
    assert sjr_code == 200, f"Expected 200 on /location/casjr, got {sjr_code}"
    assert "Saint-Jérôme" in sjr_body.decode("utf-8", errors="replace"), (
        "Expected 'Saint-Jérôme' in /location/casjr HTML"
    )

    html_routes = [
        "/",
        "/about",
        "/spec",
        "/agencies",
        "/agency/caltrain",
        "/line/caltrain/mainline",
        "/changes",
        "/design",
        "/explore",
        "/near",
        "/station/ussfo-mlbr",
        "/station/ussjc-rdw",
        "/station/ussfo-powl",
        "/station/usnwk-nwk",
        "/station/usnyc-gct",
        "/station/uschi-cus",
        "/station/uschi-clk",
        "/location/usoak",
        "/location/usnyc",
        "/location/usmlb",
        "/location/casjr",
        "/trip/ussfo-embr/ussfo-daly",
        "/trip/ussjc-rdw/ussjc-mtv",
        "/trip/ussfo-powl/usoak-mcar",
        "/trip/usnyc-tsq/usnyc-usq",
        "/trip/uschi-clk/uschi-ord",
        "/trip/uschi-cus/uschi-npv",
        "/trip/ussjc-snv/ussfo-sfo",
        "/trip/ussfo-embr/ussjc-bery",
        "/trip/uschi-cus/uschi-ord",
        "/trip/ussjc-snv/uschi-jol",
        "/trip/jptyo-tyo/jposa-sos",
        "/trip/jpkyo-kyo/jptyo-tyo",
        "/station/usbos-bos",
        "/station/cator-un",
        "/station/ussea-sea",
        "/station/camtr-gct",
        "/station/uswas-was",
        "/station/usphl-phl",
        "/station/uslax-lax",
        "/trip/cator-un/camis-yyz",
        "/trip/ussea-wlk/usstc-sea",
        "/trip/camtr-gct/cabrs-brs",
        "/trip/uswas-was/usbal-bal",
        "/trip/usphl-frk/usphl-nrg",
        "/trip/uslax-7mc/uslax-noho",
    ]
    for route in html_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        content_type = hdrs.get("content-type", "")
        assert "text/html" in content_type, (
            f"Expected HTML for {route}, got {hdrs}"
        )
        assert len(body) > 1000, (
            f"Unexpectedly small HTML response for {route}: {len(body)}B"
        )
        if route == "/changes" or route.startswith(
            ("/agency/", "/line/", "/station/", "/trip/")
        ):
            assert hdrs.get("x-frame-options") == "DENY", (
                f"Missing X-Frame-Options: DENY on SSR {route}: {hdrs}"
            )
            assert hdrs.get("referrer-policy") == (
                "strict-origin-when-cross-origin"
            ), f"Missing Referrer-Policy on SSR {route}: {hdrs}"
            assert hdrs.get("x-content-type-options") == "nosniff", (
                f"Missing nosniff on SSR {route}: {hdrs}"
            )
        if route in {"/", "/agencies"}:
            seo_text = body.decode("utf-8")
            assert '<link rel="canonical"' in seo_text, (
                f"Missing canonical link tag on {route}"
            )
            assert 'property="og:title"' in seo_text, (
                f"Missing Open Graph title meta on {route}"
            )
        if route == "/station/cator-un":
            assert "Toronto Union Station" in body.decode("utf-8"), (
                "Expected 'Toronto Union Station' on /station/cator-un"
            )
        if route in {
            "/",
            "/trip/usbrl-ctburlingame/ussjc-snv",
            "/station/usbrl-ctburlingame",
        }:
            og_text = body.decode("utf-8")
            assert (
                'name="twitter:card" content="summary_large_image"' in og_text
            ), f"Expected summary_large_image twitter:card on {route}"
            m_og = re.search(r'property="og:image" content="([^"]+)"', og_text)
            og_url = m_og.group(1) if m_og else None
            assert og_url and og_url.endswith(".png"), (
                f"Expected .png og:image on {route}, got {og_url}"
            )
        if route == "/design":
            design_text = body.decode("utf-8")
            assert "WaitGrade Badge Generator" in design_text, (
                "Expected badge generator heading on /design"
            )
            for removed_sec in [
                "Brand SVG Marks",
                "waitgrade_logo_light.svg",
                "Route-Name Collision Proof",
                "Public JSON &amp; SVG Endpoints",
            ]:
                assert removed_sec not in design_text, (
                    f"Removed section {removed_sec!r} still on /design"
                )
        if route == "/agencies":
            agencies_text = body.decode("utf-8")
            for required_src in [
                "Metra",
                "City and County of San Francisco",
                "Welding",
                "Osuna",
                "Braille Institute",
                "Curated Timetable Estimate",
                "Missing your city or transit agency?",
            ]:
                assert required_src in agencies_text, (
                    f"Missing expected agency content {required_src!r} "
                    "on /agencies"
                )
        if route == "/spec":
            spec_text = body.decode("utf-8")
            assert "v0.3" in spec_text, "Expected v0.3 in /spec page"
            assert "Walk Discomfort Penalty" in spec_text, (
                "Expected walk discomfort penalty docs in /spec"
            )
            assert "3-Layer Walkable Transfer Graph" in spec_text, (
                "Expected 3-layer transfer graph docs in /spec"
            )
            assert "Weekday Peak vs. Midday" in spec_text, (
                "Expected weekday peak/midday docs in /spec"
            )
            assert (
                "07:00\u201309:00" in spec_text
                and "16:30\u201318:30" in spec_text
            ), "Expected narrowed 2h weekday peak windows in /spec"
            assert "Evening" in spec_text and "19:00" in spec_text, (
                "Expected Evening (19:00-23:00) window docs in /spec"
            )
            assert "/api/v1/" in spec_text, (
                "Expected /api/v1/ API schema docs in /spec"
            )

    png_bodies: dict[str, bytes] = {}
    for png_route in [
        "/brand/og-default.png",
        "/og/trip/usbrl-ctburlingame/ussjc-snv.png",
        "/og/trip/jptyo-tyo/jposa-sos.png",
        "/og/trip/jptyo-tyo/jposa-sos.png?service=kodama",
        "/og/station/usbrl-ctburlingame.png",
    ]:
        p_code, p_hdrs, p_body = fetch(f"{base_url}{png_route}")
        assert p_code == 200, f"Expected 200 for {png_route}, got {p_code}"
        assert "image/png" in p_hdrs.get("content-type", ""), (
            f"Expected image/png on {png_route}, got {p_hdrs}"
        )
        assert p_body.startswith(b"\x89PNG\r\n\x1a\n"), (
            f"Invalid PNG header on {png_route}"
        )
        png_bodies[png_route] = p_body
    assert (
        png_bodies["/og/trip/jptyo-tyo/jposa-sos.png"]
        != png_bodies["/og/trip/jptyo-tyo/jposa-sos.png?service=kodama"]
    ), "Expected ?service=kodama PNG to differ from combined trip PNG"

    # Robots policy file must be served
    rob_code, _, rob_body = fetch(f"{base_url}/robots.txt")
    assert rob_code == 200, f"Expected 200 for /robots.txt, got {rob_code}"
    rob_text = rob_body.decode("utf-8")
    assert "User-agent: *" in rob_text, "Expected User-agent: * in /robots.txt"
    assert "Disallow: /api/" in rob_text, "Expected Disallow: /api/ in robots"
    assert "Disallow: /badge/" in rob_text, (
        "Expected Disallow: /badge/ in /robots.txt"
    )
    assert "Disallow: /trip/" not in rob_text, (
        "Robots must not disallow /trip/ (non-featured pages use noindex)"
    )
    assert "Sitemap:" in rob_text and "/sitemap.xml" in rob_text, (
        f"Expected Sitemap directive in /robots.txt: {rob_text!r}"
    )

    station_map, agency_map, line_map = _load_compiled_resolvers()

    def st_id(alias: str) -> str:
        resolved = station_map.get(alias.lower())
        assert resolved and _CANONICAL_ID_RE.match(resolved), (
            f"Expected canonical 26-char station UUID for {alias!r}, "
            f"got {resolved!r}"
        )
        return resolved

    def ag_id(alias: str) -> str:
        resolved = agency_map.get(alias.lower())
        assert resolved and _CANONICAL_ID_RE.match(resolved), (
            f"Expected canonical 26-char agency UUID for {alias!r}, "
            f"got {resolved!r}"
        )
        return resolved

    def ln_id(alias: str) -> str:
        resolved = line_map.get(alias.lower())
        assert resolved and _CANONICAL_ID_RE.match(resolved), (
            f"Expected canonical 26-char line UUID for {alias!r}, "
            f"got {resolved!r}"
        )
        return resolved

    caltrain_uuid = ag_id("caltrain")
    mainline_uuid = ln_id("caltrain/mainline")
    mlbr_uuid = st_id("ussfo-mlbr")
    embr_uuid = st_id("ussfo-embr")
    daly_uuid = st_id("ussfo-daly")
    tsq_uuid = st_id("times-sq-42-st")
    sbrn_uuid = st_id("ussfo-sbrn")
    kyo_uuid = st_id("jpkyo-kyo")
    tyo_uuid = st_id("jptyo-tyo")

    # Canonical opaque entity URLs must return direct 200 (no redirect hop)
    for canonical_route in [
        f"/station/{mlbr_uuid}",
        f"/station/{embr_uuid}",
        f"/agency/{caltrain_uuid}",
        f"/line/{mainline_uuid}",
        f"/trip/{embr_uuid}/{daly_uuid}",
    ]:
        direct_code, direct_hdrs = fetch_no_redirect(
            f"{base_url}{canonical_route}"
        )
        assert direct_code == 200, (
            f"Expected direct 200 on canonical {canonical_route}, "
            f"got {direct_code} (location={direct_hdrs.get('location')!r})"
        )

    # Sitemap XML serves static pages, locations, canonical UUID entities,
    # and featured trips
    sm_code, sm_hdrs, sm_body = fetch(f"{base_url}/sitemap.xml")
    assert sm_code == 200, f"Expected 200 for /sitemap.xml, got {sm_code}"
    assert "xml" in sm_hdrs.get("content-type", ""), (
        f"Expected XML content-type on /sitemap.xml, got {sm_hdrs}"
    )
    sm_root = xml.etree.ElementTree.fromstring(sm_body.decode("utf-8"))
    assert sm_root.tag.endswith("urlset"), (
        f"Expected <urlset> root on /sitemap.xml, got {sm_root.tag!r}"
    )
    sm_locs = [
        el.text for el in sm_root.iter() if el.tag.endswith("loc") and el.text
    ]
    assert any(u.endswith("/near") for u in sm_locs), (
        "Expected /near inside /sitemap.xml"
    )
    assert any(f"/station/{mlbr_uuid}" in u for u in sm_locs), (
        f"Expected /station/{mlbr_uuid} inside /sitemap.xml"
    )
    assert not any("/station/ussfo-mlbr" in u for u in sm_locs), (
        "Legacy /station/ussfo-mlbr must not appear in /sitemap.xml"
    )
    assert any("/location/usoak" in u for u in sm_locs), (
        "Expected /location/usoak inside /sitemap.xml"
    )
    assert any(f"/agency/{caltrain_uuid}" in u for u in sm_locs), (
        f"Expected /agency/{caltrain_uuid} inside /sitemap.xml"
    )
    assert not any("/agency/caltrain" in u for u in sm_locs), (
        "Legacy /agency/caltrain must not appear in /sitemap.xml"
    )
    assert any(f"/line/{mainline_uuid}" in u for u in sm_locs), (
        f"Expected /line/{mainline_uuid} inside /sitemap.xml"
    )
    assert not any("/line/caltrain/mainline" in u for u in sm_locs), (
        "Legacy /line/caltrain/mainline must not appear in /sitemap.xml"
    )
    sm_trip_urls = [u for u in sm_locs if "/trip/" in u]
    assert 1 <= len(sm_trip_urls) <= 500, (
        f"Expected featured trips only in /sitemap.xml, got {len(sm_trip_urls)}"
    )
    assert not any(
        f"/trip/{sbrn_uuid}/{daly_uuid}" in u for u in sm_trip_urls
    ), "Non-featured combinatorial trip must not appear in /sitemap.xml"

    # Featured trip has canonical, non-featured connected trip has noindex
    ft_code, _, ft_body = fetch(f"{base_url}/trip/{embr_uuid}/{daly_uuid}")
    assert ft_code == 200
    ft_html = ft_body.decode("utf-8")
    assert '<link rel="canonical"' in ft_html, (
        "Featured trip must render canonical link"
    )
    assert 'name="robots" content="noindex' not in ft_html, (
        "Featured trip must not render noindex"
    )
    nft_code, _, nft_body = fetch(f"{base_url}/trip/{sbrn_uuid}/{daly_uuid}")
    assert nft_code == 200
    nft_html = nft_body.decode("utf-8")
    assert 'name="robots" content="noindex, follow"' in nft_html, (
        "Non-featured trip must render noindex, follow"
    )
    assert '<link rel="canonical"' not in nft_html, (
        "Non-featured trip must omit canonical link"
    )

    # Atom changelog XML must serve dynamically with ETag 304 & synced <updated>
    xml_code, xml_hdrs, xml_body = fetch(f"{base_url}/changes.xml")
    assert xml_code == 200, f"Expected 200 for /changes.xml, got {xml_code}"
    assert len(xml_body) < 50 * 1024, (
        f"Expected /changes.xml < 50 KB, got {len(xml_body)} bytes"
    )
    assert "application/atom+xml" in xml_hdrs.get("content-type", ""), (
        f"Expected application/atom+xml content-type on /changes.xml, "
        f"got {xml_hdrs}"
    )
    xml_etag = xml_hdrs.get("etag")
    assert xml_etag, f"Missing ETag header on /changes.xml: {xml_hdrs}"
    xml_304_code, _, _ = fetch(
        f"{base_url}/changes.xml", headers={"If-None-Match": xml_etag}
    )
    assert xml_304_code == 304, (
        f"Expected 304 on If-None-Match for /changes.xml, got {xml_304_code}"
    )
    parsed_feed = xml.etree.ElementTree.fromstring(xml_body.decode("utf-8"))
    assert parsed_feed.tag.endswith("feed"), (
        f"Expected Atom <feed> root on /changes.xml, got {parsed_feed.tag!r}"
    )
    atom_updated = parsed_feed.findtext("{http://www.w3.org/2005/Atom}updated")
    _, _, changes_json_raw = fetch(f"{base_url}/api/v1/changes")
    changes_last_checked = json.loads(changes_json_raw.decode("utf-8")).get(
        "lastCheckedAt"
    )
    assert atom_updated == changes_last_checked, (
        f"Expected /changes.xml <updated> {atom_updated!r} == "
        f"/api/v1/changes lastCheckedAt {changes_last_checked!r}"
    )

    # Removed pages must return HTTP 404 with custom noindex page
    for removed in ["/studio", "/calculator"]:
        code404, _, body404 = fetch(f"{base_url}{removed}")
        assert code404 == 404, (
            f"Expected 404 for removed route {removed}, got {code404}"
        )
        assert b"Page not found" in body404 and b"noindex" in body404, (
            f"Expected custom noindex 404 body for {removed}"
        )

    # Legacy alias & uppercase HTML URLs must 301 redirect cleanly to UUIDs
    redirect_cases = [
        ("/station/ussfo-embr", f"/station/{embr_uuid}"),
        ("/station/times-sq-42-st", f"/station/{tsq_uuid}"),
        ("/station/millbrae", f"/station/{mlbr_uuid}"),
        ("/station/USSFO-MLBR", f"/station/{mlbr_uuid}"),
        (f"/station/{mlbr_uuid.upper()}", f"/station/{mlbr_uuid}"),
        ("/trip/ussfo-embr/ussfo-daly", f"/trip/{embr_uuid}/{daly_uuid}"),
        ("/trip/kyoto/tokyo", f"/trip/{kyo_uuid}/{tyo_uuid}"),
        ("/agency/caltrain", f"/agency/{caltrain_uuid}"),
        ("/agency/Caltrain", f"/agency/{caltrain_uuid}"),
        ("/line/caltrain/mainline", f"/line/{mainline_uuid}"),
        ("/line/Caltrain/Mainline", f"/line/{mainline_uuid}"),
    ]
    for legacy, canonical_path in redirect_cases:
        r_code, r_hdrs = fetch_no_redirect(f"{base_url}{legacy}")
        assert r_code == 301, (
            f"Expected 301 redirect for {legacy}, got {r_code}"
        )
        location = r_hdrs.get("location", "")
        assert location.endswith(canonical_path), (
            f"Expected {legacy} -> {canonical_path}, got {location!r}"
        )
        assert r_hdrs.get("x-waitgrade-spec") == "0.3", (
            f"Missing spec header 0.3 on 301 {legacy}"
        )
        assert "max-age=" in r_hdrs.get("cache-control", ""), (
            f"Missing cache-control max-age on 301 {legacy}: {r_hdrs}"
        )

    # Unknown or disallowed routes return 404 no-store; bad near is 400
    for missing_route, expected_status in [
        ("/agency/nonexistent-agency", 404),
        ("/agency/tokaido-shinkansen", 404),
        ("/line/caltrain/nonexistent-line", 404),
        ("/line/nonexistent-line-uuid", 404),
        ("/api/v1/agency/nonexistent-agency", 404),
        ("/api/v1/trip/ussjc-snv/usamr-gnb", 404),
        ("/api/v1/near?lat=999&lon=0", 400),
    ]:
        m_code, m_hdrs, _ = fetch(f"{base_url}{missing_route}")
        assert m_code == expected_status, (
            f"Expected {expected_status} for {missing_route}, got {m_code}"
        )
        assert m_hdrs.get("cache-control") == "no-store", (
            f"Expected no-store on {missing_route}, "
            f"got {m_hdrs.get('cache-control')}"
        )

    # Self-trips must return 404 no-store (never 301 redirect loops)
    self_code, self_hdrs, _ = fetch(f"{base_url}/trip/{mlbr_uuid}/{mlbr_uuid}")
    assert self_code == 404, f"Expected 404 for self-trip, got {self_code}"
    assert self_hdrs.get("cache-control") == "no-store", (
        "Expected no-store on self-trip 404, "
        f"got {self_hdrs.get('cache-control')}"
    )

    # Unknown ?service= filters must return 404 no-store
    for bogus_route in [
        "/api/v1/station/usbrl-ctburlingame?service=bogus",
        "/badge/station/usbrl-ctburlingame.svg?service=bogus",
        "/og/trip/jptyo-tyo/jposa-sos.png?service=bogus",
    ]:
        b_code, b_hdrs, _ = fetch(f"{base_url}{bogus_route}")
        assert b_code == 404, f"Expected 404 for {bogus_route}, got {b_code}"
        assert b_hdrs.get("cache-control") == "no-store", (
            f"Expected no-store on {bogus_route}, "
            f"got {b_hdrs.get('cache-control')}"
        )

    # Health endpoint (no-store + CORS + spec header + nosniff)
    h_code, h_hdrs, h_body = fetch(f"{base_url}/api/v1/health")
    assert h_code == 200, f"Expected 200 for /api/v1/health, got {h_code}"
    assert "application/json" in h_hdrs.get("content-type", ""), (
        "Bad content-type on health"
    )
    assert h_hdrs.get("access-control-allow-origin") == "*", (
        "Missing CORS header on health"
    )
    assert h_hdrs.get("x-waitgrade-spec") == "0.3", (
        "Missing spec header 0.3 on health"
    )
    assert h_hdrs.get("x-content-type-options") == "nosniff", (
        "Missing nosniff header on health"
    )
    assert h_hdrs.get("cache-control") == "no-store", (
        f"Expected no-store on health, got {h_hdrs.get('cache-control')}"
    )
    health_json = json.loads(h_body.decode("utf-8"))
    assert health_json.get("ok") is True
    assert health_json.get("specVersion") == "0.3"

    # Cached snapshot API routes + headers + ETag 304 check
    api_routes = [
        "/api/v1/stations",
        "/api/v1/agencies",
        "/api/v1/agency/caltrain",
        f"/api/v1/agency/{caltrain_uuid}",
        "/api/v1/changes",
        "/api/v1/sources",
        f"/api/v1/station/{mlbr_uuid}?service=bart",
        "/api/v1/station/ussfo-mlbr?service=bart",
        "/api/v1/station/millbrae?service=bart",
        "/api/v1/station/usnwk-nwk",
        "/api/v1/station/usbrl-ctburlingame",
        "/api/v1/trip/jptyo-tyo/jposa-sos?service=kodama",
        "/api/v1/trip/jpkyo-kyo/jptyo-tyo?service=nozomi",
        "/api/v1/trip/tokyo/shin-osaka?service=kodama",
        "/api/v1/trip/ussjc-rdw/ussjc-mtv",
        "/api/v1/trip/ussjc-mtv/ussjc-dir",
        "/api/v1/trip/usbrl-ctburlingame/ussjc-snv",
        "/api/v1/trip/usnyc-tsq/usnyc-usq",
        "/api/v1/trip/uschi-clk/uschi-ord",
        "/api/v1/trip/ussjc-snv/ussfo-sfo",
        "/api/v1/trip/ussfo-embr/ussjc-bery",
        "/api/v1/trip/uschi-cus/uschi-ord",
        "/api/v1/trip/ussjc-snv/uschi-jol",
        "/api/v1/od/bart/EMBR/DALY",
        "/api/v1/od/bart/POWL/MCAR",
        "/api/v1/station/cator-un",
        "/api/v1/station/ussea-sea",
        "/api/v1/trip/cator-un/camis-yyz",
        "/api/v1/trip/uswas-was/usbal-bal",
        "/api/v1/trip/usphl-frk/usphl-nrg",
        "/api/v1/trip/uslax-7mc/uslax-noho",
        "/api/v1/near?lat=37.7524&lon=-122.4154",
        "/api/v1/near?lat=21.307&lon=-157.858",
    ]
    for route in api_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "application/json" in hdrs.get("content-type", ""), (
            f"Bad content-type on {route}"
        )
        assert hdrs.get("access-control-allow-origin") == "*", (
            f"Missing CORS header on {route}"
        )
        assert hdrs.get("x-waitgrade-spec") == "0.3", (
            f"Missing spec header 0.3 on {route}"
        )
        assert hdrs.get("x-content-type-options") == "nosniff", (
            f"Missing nosniff header on {route}"
        )
        assert "x-frame-options" not in hdrs, (
            f"Unexpected X-Frame-Options on JSON API {route}: {hdrs}"
        )
        assert "max-age=86400" in hdrs.get("cdn-cache-control", ""), (
            f"Missing CDN-Cache-Control max-age=86400 on {route}: {hdrs}"
        )
        etag = hdrs.get("etag")
        assert etag, f"Missing ETag header on {route}"
        code304, _, _ = fetch(
            f"{base_url}{route}", headers={"If-None-Match": etag}
        )
        assert code304 == 304, (
            f"Expected 304 on If-None-Match for {route}, got {code304}"
        )
        data = json.loads(body.decode("utf-8"))
        if route == "/api/v1/agency/caltrain":
            assert data.get("feedId") == "caltrain", data
            assert len(data.get("lines", [])) >= 1, data
            assert data.get("stationCount") >= 1, data
        if route == "/api/v1/trip/usbrl-ctburlingame/ussjc-snv":
            periods = data.get("combined", {}).get("weekdayPeriods", {})
            assert "evening" in periods, (
                f"Expected weekdayPeriods.evening in API response: {periods}"
            )
        if route == "/api/v1/stations":
            station_count = len(data["stations"])
            assert station_count >= 1500, (
                f"Expected >= 1500 indexed stations, got {station_count}"
            )
            feed_meta = data.get("feedMeta", {})
            assert len(feed_meta) == 47, (
                f"Expected 47 feedMeta entries, got {len(feed_meta)}"
            )
        if route == "/api/v1/agencies":
            feeds = data.get("feeds", [])
            assert len(feeds) == 47, (
                f"Expected 47 feeds on /api/v1/agencies, got {len(feeds)}"
            )
            assert len(data.get("curated", [])) == 1, (
                f"Expected 1 curated entry on /api/v1/agencies, got {data}"
            )
            assert len(data.get("regions", [])) == 12, (
                f"Expected 12 regions on /api/v1/agencies, got {data}"
            )
            for ag in feeds:
                cov = ag.get("coverage", {})
                assert cov.get("includedSummary"), (
                    f"Missing includedSummary for {ag.get('id')}"
                )
                assert cov.get("excludedSummary"), (
                    f"Missing excludedSummary for {ag.get('id')}"
                )
                assert isinstance(ag.get("modes"), list) and ag["modes"], (
                    f"Missing modes[] for {ag.get('id')}"
                )
                dist = ag.get("gradeDistribution", {})
                dist_sum = sum(
                    dist.get(k, 0) for k in ("A", "B", "C", "D", "F", "dash")
                )
                assert dist_sum == ag.get("stationCount"), (
                    f"Grade distribution sum mismatch on {ag.get('id')}"
                )
        if route == "/api/v1/sources":
            assert len(data.get("feeds", [])) == 47, (
                f"Expected 47 feeds on /api/v1/sources, got {data}"
            )
            assert len(data.get("curated", [])) == 1, (
                f"Expected 1 curated entry on /api/v1/sources, got {data}"
            )
        if route == "/api/v1/changes":
            assert len(body) < 100 * 1024, (
                f"Expected /api/v1/changes < 100 KB, got {len(body)} bytes"
            )
            assert data.get("schemaVersion") == 1, (
                f"Bad schemaVersion on /api/v1/changes: {data}"
            )
            assert data.get("lastCheckedAt"), (
                f"Missing lastCheckedAt on /api/v1/changes: {data}"
            )
            assert isinstance(data.get("feedsCheckedCount"), int), (
                f"Expected int feedsCheckedCount on /api/v1/changes: {data}"
            )
            assert isinstance(data.get("days"), list), (
                f"Expected days[] list on /api/v1/changes: {data}"
            )
        if route == "/api/v1/near?lat=37.7524&lon=-122.4154":
            q = data.get("query", {})
            assert q.get("lat") == 37.752, f"Bad quantized lat: {q}"
            assert q.get("lon") == -122.415, f"Bad quantized lon: {q}"
            assert q.get("radiusM") == 800, f"Bad default radiusM: {q}"
            assert data.get("covered") is True, data
            assert data.get("distanceKind") == "straight-line", data
            assert data.get("barrierCaveat"), data
            stops = data.get("stops") or []
            assert len(stops) >= 1, f"Expected stops near 94110: {data}"
            dists = [s["distanceM"] for s in stops]
            assert dists == sorted(dists), (
                f"Stops must sort by distanceM: {dists}"
            )
            assert all("walkMin" not in s and "walk" not in s for s in stops), (
                f"Unexpected walk time field in /api/v1/near stops: {stops}"
            )
        if route == "/api/v1/near?lat=21.307&lon=-157.858":
            assert data.get("covered") is False, data
            assert data.get("stops") == [], data
        if "service=kodama" in route:
            tier = data.get("selectedTier") or data.get("tier")
            assert tier["summary"]["weekdayGrade"] == "C", (
                f"Unexpected Kodama grade: {data}"
            )
            assert abs(tier["summary"]["weekdayHEff"] - 41.5) <= 0.3
        if route in {
            "/api/v1/trip/ussjc-snv/ussfo-sfo",
            "/api/v1/trip/ussfo-embr/ussjc-bery",
            "/api/v1/trip/uschi-cus/uschi-ord",
            "/api/v1/trip/ussjc-snv/uschi-jol",
        }:
            summary = data.get("transferSummary")
            assert isinstance(summary, dict), (
                f"Expected transferSummary on multi-hop API {route}: {data}"
            )
            assert summary.get("calculationNote"), (
                f"Expected calculationNote on {route}: {summary}"
            )
            legs = summary.get("representativeLegs") or []
            assert len(legs) >= 1, (
                f"Expected representativeLegs on multi-hop API {route}: {data}"
            )
            assert all(leg.get("wdGrade") for leg in legs), (
                f"Expected per-leg wdGrade on {route}: {legs}"
            )
            if route == "/api/v1/trip/ussjc-snv/uschi-jol":
                assert summary.get("spansMultipleDays") is True, (
                    "Expected spansMultipleDays=True on "
                    f"Sunnyvale->Joliet: {summary}"
                )

    for data_asset in ["/data/v1/client-index.json", "/data/v1/geo/index.json"]:
        d_code, _, d_body = fetch(f"{base_url}{data_asset}")
        assert d_code == 200, f"Expected 200 for {data_asset}, got {d_code}"
        parsed_asset = json.loads(d_body.decode("utf-8"))
        assert parsed_asset.get("specVersion") == "0.3", data_asset
        if data_asset == "/data/v1/client-index.json":
            assert len(parsed_asset.get("stations", [])) < 500, (
                "client-index.json must only contain featured stations"
            )
            assert len(parsed_asset.get("regions", {})) >= 8, parsed_asset
            assert "feedStops" not in d_body.decode("utf-8"), (
                "client-index.json must omit feedStops"
            )

    # Edge SVG badge routes (including coercion of deprecated lockup=none)
    svg_routes = [
        "/badge/custom.svg?wd=C&we=D&surface=dark",
        "/badge/custom.svg?wd=A&we=A&condense=1",
        "/badge/custom.svg?wd=-&we=F",
        "/badge/custom.svg?wd=A&we=B&lockup=none",
        "/badge/station/ussfo-mlbr.svg",
        "/badge/station/millbrae.svg",
        "/badge/station/usnwk-nwk.svg",
        "/badge/trip/ussfo-embr/ussfo-daly.svg",
        "/badge/trip/ussfo-powl/usoak-mcar.svg",
        "/badge/trip/usnyc-tsq/usnyc-usq.svg",
        "/badge/trip/uschi-clk/uschi-ord.svg",
        "/badge/trip/jptyo-tyo/jposa-sos.svg?service=kodama",
        "/badge/od/bart/EMBR/DALY.svg",
        "/badge/od/caltrain/redwood_city/mountain_view.svg",
    ]
    for route in svg_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "image/svg+xml" in hdrs.get("content-type", ""), (
            f"Bad SVG content-type on {route}"
        )
        expected_csp = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        assert hdrs.get("x-content-type-options") == "nosniff", (
            f"Missing nosniff header on {route}"
        )
        assert "max-age=86400" in hdrs.get("cdn-cache-control", ""), (
            f"Missing CDN-Cache-Control max-age=86400 on {route}: {hdrs}"
        )
        assert hdrs.get("content-security-policy") == expected_csp, (
            f"Missing/unexpected SVG CSP on {route}: "
            f"{hdrs.get('content-security-policy')!r}"
        )
        text = body.decode("utf-8")
        assert "<svg" in text and text.endswith("</svg>"), (
            f"Invalid SVG payload on {route}"
        )
        if "lockup=none" in route:
            assert 'width="123"' in text, (
                "Expected lockup=none to coerce to right mark (width=123)"
            )

    print(
        f"[http-smoke] Verified {len(html_routes)} HTML routes, "
        f"301 redirects, 404 removals, {len(api_routes)} JSON API routes "
        f"(ETag 304), and {len(svg_routes)} SVG endpoints."
    )


def _make_page_error_handler(
    errors: list[str],
) -> collections.abc.Callable[[sync_api.Error], None]:
    """Creates a listener that records uncaught Playwright page errors.

    Args:
        errors: Mutable list receiving formatted error descriptions.

    Returns:
        Callback suitable for `page.on("pageerror", ...)`.
    """

    def handle_page_error(err: sync_api.Error) -> None:
        errors.append(f"pageerror: {err}")

    return handle_page_error


def _make_response_error_handler(
    errors: list[str],
    *,
    allowed_404_urls: collections.abc.Container[str] = (),
    failed_urls: list[str] | None = None,
) -> collections.abc.Callable[[sync_api.Response], None]:
    """Creates a listener recording unexpected HTTP 4xx/5xx response URLs.

    Args:
        errors: Mutable list receiving formatted `http.<status>: <url>` entries.
        allowed_404_urls: Exact response URLs intentionally expected to return
            404.
        failed_urls: Optional list recording unexpected failing responses so
            subsequent console 404 messages can include the failing URL.

    Returns:
        Callback suitable for `page.on("response", ...)`.
    """

    def handle_response(resp: sync_api.Response) -> None:
        if resp.status < 400:
            return
        if resp.status == 404 and resp.url in allowed_404_urls:
            return
        if failed_urls is not None:
            failed_urls.append(f"{resp.status} {resp.url}")
        errors.append(f"http.{resp.status}: {resp.url}")

    return handle_response


def _attach_page_error_listeners(
    page: sync_api.Page,
    errors: list[str],
    *,
    allowed_404_urls: collections.abc.Collection[str] = (),
) -> None:
    """Attaches pageerror, console, and HTTP error response listeners to a page.

    Args:
        page: Playwright page to observe.
        errors: Mutable list receiving formatted error descriptions.
        allowed_404_urls: Exact URLs allowed to return HTTP 404 without failing.
    """
    allowed = frozenset(allowed_404_urls)
    failed_urls: list[str] = []
    page.on("pageerror", _make_page_error_handler(errors))
    page.on(
        "response",
        _make_response_error_handler(
            errors, allowed_404_urls=allowed, failed_urls=failed_urls
        ),
    )

    def handle_console(msg: sync_api.ConsoleMessage) -> None:
        if msg.type != "error":
            return
        loc = (msg.location or {}).get("url", "")
        is_network_err = (
            "404" in msg.text or "Failed to load resource" in msg.text
        )
        if is_network_err and loc in allowed:
            return
        details: list[str] = []
        if loc:
            details.append(loc)
        elif page.url:
            details.append(f"page={page.url}")
        if is_network_err and failed_urls:
            details.append(f"failed={failed_urls[-1]}")
        suffix = f" ({', '.join(details)})" if details else ""
        errors.append(f"console.{msg.type}: {msg.text}{suffix}")

    page.on("console", handle_console)


def run_axe_checks(page: sync_api.Page, context_label: str) -> None:
    """Runs WCAG 2.1 AA axe-core checks and fails on serious/critical issues.

    Args:
        page: Active Playwright page loaded to target route or state.
        context_label: Human-readable label for assertion failure diagnostics.
    """
    assert _AXE_PATH.exists(), f"Missing axe-core bundle at {_AXE_PATH}"
    has_axe = page.evaluate("typeof window.axe === 'object'")
    if not has_axe:
        page.add_script_tag(path=str(_AXE_PATH))
    violations = page.evaluate(
        """async () => {
            const res = await window.axe.run(document, {
                runOnly: {
                    type: 'tag',
                    values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
                },
            });
            return res.violations
                .filter(
                    (v) => v.impact === 'critical' || v.impact === 'serious'
                )
                .map((v) => ({
                    id: v.id,
                    impact: v.impact,
                    help: v.help,
                    nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
                }));
        }"""
    )
    assert not violations, (
        f"WCAG axe violations on {context_label}: "
        f"{json.dumps(violations, indent=2)}"
    )


def verify_semantic_dom(page: sync_api.Page, base_url: str) -> None:
    """Verifies semantic headings, landmarks, tables, and external link cues.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
    """
    for route in [
        "/",
        "/near",
        "/explore",
        "/station/ussfo-mlbr",
        "/trip/ussfo-embr/ussfo-daly",
        "/changes",
        "/design",
    ]:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        main_tabindex = page.locator("main#main-content").get_attribute(
            "tabindex"
        )
        assert main_tabindex == "-1", (
            f"Expected <main id='main-content' tabindex='-1'> on {route}"
        )
        assert page.locator("main h2").count() >= 1, (
            f"Expected at least one <h2> heading inside <main> on {route}"
        )
        if route == "/":
            footer_sr = page.locator(
                'footer a[target="_blank"] .sr-only'
            ).all_inner_texts()
            assert any("new tab" in t.lower() for t in footer_sr), (
                "Missing screen-reader new-tab cue on footer external link"
            )
        if route == "/explore":
            assert (
                page.locator('nav[aria-label="Browse by city"]').count() == 1
            ), "Missing <nav aria-label='Browse by city'> on /explore"

    page.goto(f"{base_url}/about", wait_until="networkidle")
    about_regions = page.locator('[role="region"][tabindex="0"] table')
    assert about_regions.count() >= 2, (
        "Expected keyboard-scrollable role=region tables on /about"
    )
    assert page.locator("table caption.sr-only").count() >= 2, (
        "Expected <caption> elements on /about tables"
    )
    th_missing_scope = page.evaluate(
        """() => Array.from(document.querySelectorAll('table thead th')).filter(
            (th) => th.getAttribute('scope') !== 'col'
        ).length"""
    )
    assert th_missing_scope == 0, (
        "Found <thead><th> missing scope='col' on /about"
    )
    bad_example_rows = page.evaluate(
        """() => Array.from(
            document.querySelectorAll('.about-examples-card tbody tr')
        ).filter((tr) => tr.querySelectorAll('a[href]').length > 1).length"""
    )
    assert bad_example_rows == 0, (
        "Worked Examples table rows should have at most 1 link per row"
    )

    page.goto(f"{base_url}/spec", wait_until="networkidle")
    assert page.locator('[role="region"][tabindex="0"] table').count() >= 1, (
        "Missing scrollable role=region table on /spec"
    )
    assert page.locator("table caption.sr-only").count() >= 1, (
        "Missing <caption> on /spec table"
    )
    spec_th_missing = page.evaluate(
        """() => Array.from(document.querySelectorAll('table thead th')).filter(
            (th) => th.getAttribute('scope') !== 'col'
        ).length"""
    )
    assert spec_th_missing == 0, (
        "Found <thead><th> missing scope='col' on /spec"
    )

    page.goto(f"{base_url}/agencies", wait_until="networkidle")
    missing_blank_cue = page.evaluate(
        """() => Array.from(
            document.querySelectorAll('a[target="_blank"]')
        ).filter(
            (a) => !(a.textContent || '').toLowerCase().includes('new tab')
        ).length"""
    )
    assert missing_blank_cue == 0, (
        "Found external target=_blank link missing new-tab screen-reader cue"
    )


def verify_axe_sweeps(page: sync_api.Page, base_url: str) -> None:
    """Runs axe-core WCAG 2.1 AA sweeps across all public routes and states.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
    """
    near_route = (
        "/near?lat=37.752&lon=-122.415&label=94110%20(Mission)"
        "&region=bay-area&q=94110"
    )
    for route in [
        "/",
        near_route,
        "/explore",
        "/station/ussfo-mlbr",
        "/location/usoak",
        "/trip/ussfo-embr/ussfo-daly",
        "/about",
        "/spec",
        "/agencies",
        "/agency/caltrain",
        "/line/caltrain/mainline",
        "/changes",
        "/design",
    ]:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        run_axe_checks(page, f"route {route}")

    # Open combobox states on Home (empty focus + typed query + Near Me tab)
    page.goto(f"{base_url}/", wait_until="networkidle")
    orig = page.locator("#lookup-origin")
    orig.click()
    page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )
    run_axe_checks(page, "Home open empty combobox")
    orig.fill("Embarcadero")
    page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )
    run_axe_checks(page, "Home open typed combobox")
    page.get_by_role("tab", name="Near Me", exact=True).click()
    page.wait_for_selector("#lookup-near", timeout=10000)
    run_axe_checks(page, "Home Near Me tab")

    # Station page with expanded line card + Share drawer
    page.goto(f"{base_url}/station/ussfo-mlbr", wait_until="networkidle")
    page.locator("button.sb-line-head-btn").first.click()
    page.wait_for_selector(".sb-current-row", timeout=10000)
    page.locator(
        'summary:has-text("Use This Evidence — Cite, Share & Act")'
    ).click()
    page.locator(".share-drawer summary.share-embed-subdrawer-summary").click()
    page.wait_for_selector(".share-preview-box svg", timeout=10000)
    run_axe_checks(page, "Station expanded line + share drawer")

    # Trip page with Share drawer open
    page.goto(
        f"{base_url}/trip/ussfo-embr/ussfo-daly", wait_until="networkidle"
    )
    page.locator(
        'summary:has-text("Use This Evidence — Cite, Share & Act")'
    ).click()
    page.locator(".share-drawer summary.share-embed-subdrawer-summary").click()
    page.wait_for_selector(".share-preview-box svg", timeout=10000)
    run_axe_checks(page, "Trip share drawer")


def verify_keyboard_flows(page: sync_api.Page, base_url: str) -> None:
    """Verifies skip link, tabs, combobox ARIA/keyboard, and Enter safety.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
    """
    page.goto(f"{base_url}/", wait_until="networkidle")

    # 1. Skip link reaches focus, becomes visible, and moves focus to <main>
    page.keyboard.press("Tab")
    skip_info = page.evaluate(
        """() => {
            const el = document.activeElement;
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
                cls: el.className,
                top: r.top,
                height: r.height,
            };
        }"""
    )
    assert skip_info and "skip-link" in skip_info["cls"], (
        f"Expected first Tab focus on .skip-link, got {skip_info}"
    )
    assert skip_info["top"] >= 0 and skip_info["height"] > 0, (
        f"Skip link should move on-screen when focused: {skip_info}"
    )
    page.keyboard.press("Enter")
    focused_id = page.evaluate("document.activeElement?.id || ''")
    assert focused_id == "main-content", (
        f"Skip link Enter should focus #main-content, got {focused_id!r}"
    )

    # 2. Submit error + destOpen clearing when switching tabs
    orig = page.locator("#lookup-origin")
    orig.click()
    orig.fill("InvalidStationXYZ999")
    page.keyboard.press("Enter")
    page.wait_for_selector('[role="alert"]', timeout=5000)
    page.locator("#lookup-dest").click()
    page.wait_for_selector(".lookup-popover", timeout=5000)
    page.get_by_role("tab", name="Trip", exact=True).focus()
    page.keyboard.press("ArrowRight")
    station_tab = page.get_by_role("tab", name="Station", exact=True)
    assert station_tab.get_attribute("aria-selected") == "true", (
        "ArrowRight on Trip tab should activate Station tab"
    )
    assert page.locator("#lookup-dest").count() == 0, (
        "Station tab should hide dest field and clear destOpen"
    )
    assert page.locator('.lookup-error[role="alert"]').count() == 0, (
        "ArrowRight tab switch should clear submitError"
    )
    orig.fill("Embarcadero")
    assert page.locator('button[aria-label="Clear station"]').count() == 1, (
        "Expected mode-aware 'Clear station' label on Station tab"
    )

    page.get_by_role("tab", name="Station", exact=True).focus()
    page.keyboard.press("ArrowLeft")
    assert page.locator("#lookup-dest").count() == 1, (
        "ArrowLeft on Station tab should return to Trip tab"
    )
    assert (
        page.locator('button[aria-label="Clear origin station"]').count() == 1
    ), "Expected mode-aware 'Clear origin station' label on Trip tab"

    # 3. Combobox 0-match ArrowDown guard + listbox child isolation
    orig.click()
    orig.fill("ZzzNoMatchStation999")
    page.wait_for_selector(".lookup-empty", timeout=5000)
    page.keyboard.press("ArrowDown")
    assert page.locator("#lookup-origin-list .lookup-empty").count() == 0, (
        ".lookup-empty must live outside role=listbox"
    )
    assert page.locator(".lookup-popover .lookup-empty").count() == 1, (
        "Missing .lookup-empty inside .lookup-popover"
    )

    # 4. Combobox ArrowDown/Up/Escape/Tab & aria-selected sync
    orig.fill("Redwood City")
    page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )
    page.keyboard.press("ArrowDown")
    first_opt = page.locator("#lookup-origin-list button[role='option']").first
    assert first_opt.get_attribute("aria-selected") == "true", (
        "ArrowDown should mark active option aria-selected=true"
    )
    assert orig.get_attribute("aria-activedescendant") == (
        first_opt.get_attribute("id")
    ), "aria-activedescendant must track highlighted option id"
    page.keyboard.press("ArrowUp")
    page.keyboard.press("Escape")
    assert orig.get_attribute("aria-expanded") == "false", (
        "Escape should collapse combobox popover"
    )
    orig.click()
    page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )
    page.keyboard.press("Tab")
    assert orig.get_attribute("aria-expanded") == "false", (
        "Tab should dismiss combobox popover cleanly"
    )

    # 5. Pre-filled Enter regression + compact inline error on /trip/*
    station_map, _, _ = _load_compiled_resolvers()
    embr_daly_path = (
        f"/trip/{station_map['ussfo-embr']}/{station_map['ussfo-daly']}"
    )
    page.goto(f"{base_url}{embr_daly_path}", wait_until="networkidle")
    page.wait_for_selector(".lookup-form--compact", timeout=10000)
    comp_orig = page.locator("#lookup-origin")
    comp_dest = page.locator("#lookup-dest")
    comp_orig.click()
    assert page.locator("#lookup-origin-list .tl-code").count() == 0, (
        "Combobox options must not render raw internal station codes (#16)"
    )
    with page.expect_navigation(wait_until="networkidle"):
        page.keyboard.press("Enter")
    assert page.evaluate("window.location.pathname") == embr_daly_path, (
        "Enter on pre-filled origin must keep current trip, not hijack station"
    )
    assert "Embarcadero" in comp_orig.input_value(), (
        "Origin input changed unexpectedly on pre-filled Enter"
    )
    assert "Daly City" in comp_dest.input_value(), (
        "Destination input wiped unexpectedly on pre-filled Enter"
    )

    page.locator('button[aria-label="Clear destination station"]').click()
    page.locator(".lookup-go-btn").click()
    page.wait_for_selector(
        '.lookup-form--compact .lookup-error[role="alert"]', timeout=5000
    )
    assert page.evaluate("window.location.pathname") == embr_daly_path, (
        "Compact lookup must stay on page with inline error when dest is empty"
    )


def verify_mobile_station_card_layout(
    page: sync_api.Page,
    st_route: str,
    viewport_width: int,
) -> None:
    """Checks expanded station card geometry for mobile layout regressions.

    Args:
        page: Active mobile Playwright page with an expanded `.sb-card`.
        st_route: Route path being checked for diagnostic failure messages.
        viewport_width: Viewport width in CSS pixels (e.g. 320 or 390).
    """
    min_content_w = 120 if viewport_width >= 375 else 85
    report = page.evaluate(
        """(minContentW) => {
            const cur = document.querySelector('.sb-current-row');
            if (!cur) return { error: 'Missing .sb-current-row' };
            const card = cur.closest('.sb-card');
            if (!card) return { error: 'Missing parent .sb-card' };
            const issues = [];
            if (card.scrollWidth > card.clientWidth + 1) {
                issues.push(
                    `card overflow: sw=${card.scrollWidth} ` +
                    `cw=${card.clientWidth}`
                );
            }
            const title = card.querySelector('.sb-line-title');
            const sub = card.querySelector('.sb-line-sub');
            if (title && sub) {
                const tr = title.getBoundingClientRect();
                const sr = sub.getBoundingClientRect();
                if (sr.top < tr.bottom - 1) {
                    issues.push(
                        `header title/sub inline: tBot=${tr.bottom} ` +
                        `sTop=${sr.top}`
                    );
                }
            }
            const headLeft = card.querySelector('.sb-line-head-left');
            const headRight = card.querySelector('.sb-line-head-right');
            if (headLeft && headRight) {
                const lr = headLeft.getBoundingClientRect();
                const rr = headRight.getBoundingClientRect();
                if (
                    rr.width > 0 &&
                    rr.height > 0 &&
                    rr.top < lr.bottom - 1 &&
                    rr.left < lr.right - 1
                ) {
                    issues.push(
                        `header left/right overlap: l=${JSON.stringify(lr)} ` +
                        `r=${JSON.stringify(rr)}`
                    );
                }
            }
            const rows = Array.from(card.querySelectorAll('.line-table-row'));
            if (rows.length === 0) {
                issues.push('No .line-table-row inside expanded card');
            }
            rows.forEach((row, idx) => {
                const rowR = row.getBoundingClientRect();
                const left = row.querySelector('.sb-row-left');
                const content = row.querySelector('.sb-row-content');
                const dest = row.querySelector('.sb-row-dest');
                const rail = row.querySelector('.line-rail');
                const right = row.querySelector('.sb-row-right');
                if (!left || !content || !dest || !rail || !right) {
                    issues.push(`row ${idx}: missing sub-elements`);
                    return;
                }
                const leftR = left.getBoundingClientRect();
                const contR = content.getBoundingClientRect();
                const destR = dest.getBoundingClientRect();
                const railR = rail.getBoundingClientRect();
                const rightR = right.getBoundingClientRect();
                if (contR.width < minContentW) {
                    issues.push(`row ${idx}: crushed content w=${contR.width}`);
                }
                if (
                    (destR.width < 36 && destR.height > 28) ||
                    destR.height > 96
                ) {
                    issues.push(
                        `row ${idx}: wrapped dest w=${destR.width} ` +
                        `h=${destR.height}`
                    );
                }
                if (rightR.left < leftR.right - 1) {
                    issues.push(
                        `row ${idx}: right overlaps left ` +
                        `${rightR.left} < ${leftR.right}`
                    );
                }
                if (rightR.left < railR.right + 4) {
                    issues.push(
                        `row ${idx}: right overlaps rail ` +
                        `${rightR.left} < ${railR.right + 4}`
                    );
                }
                if (rightR.right > rowR.right + 1) {
                    issues.push(
                        `row ${idx}: right clips row ` +
                        `${rightR.right} > ${rowR.right}`
                    );
                }
            });
            const curR = cur.getBoundingClientRect();
            const curRail = cur.querySelector('.line-rail');
            const curLeft = cur.querySelector('.sb-row-left');
            if (!curRail || !curLeft) {
                issues.push('current row missing rail or left container');
            } else {
                const railR = curRail.getBoundingClientRect();
                const leftR = curLeft.getBoundingClientRect();
                if (railR.height < curR.height - 22) {
                    issues.push(
                        `current rail not stretched: railH=${railR.height} ` +
                        `rowH=${curR.height}`
                    );
                }
                const curCode = cur.querySelector('.sb-current-code');
                if (curCode) {
                    const codeR = curCode.getBoundingClientRect();
                    if (codeR.left < leftR.right - 1) {
                        issues.push(
                            `current code overlaps left: ` +
                            `${codeR.left} < ${leftR.right}`
                        );
                    }
                }
            }
            return { issues };
        }""",
        min_content_w,
    )
    assert report and not report.get("error") and not report.get("issues"), (
        f"Mobile station card layout issues on {st_route} at "
        f"{viewport_width}px: {report}"
    )


def verify_mobile_and_forced_colors(
    browser: sync_api.Browser,
    base_url: str,
    errors: list[str],
) -> None:
    """Checks 320/375/390/landscape touch targets, 16px inputs, and HCM.

    Args:
        browser: Running Playwright Chromium browser instance.
        base_url: Base origin of the running WaitGrade server.
        errors: Shared browser error list for console and page errors.
    """
    viewports = [
        (320, 568),
        (375, 812),
        (390, 844),
        (667, 375),
    ]
    near_route = (
        "/near?lat=37.752&lon=-122.415&label=94110%20(Mission)"
        "&region=bay-area&q=94110"
    )
    routes = [
        "/",
        near_route,
        "/explore",
        "/station/ussfo-mlbr",
        "/trip/ussfo-embr/ussfo-daly",
        "/location/usoak",
        "/design",
        "/about",
        "/agencies",
        "/agency/caltrain",
        "/line/caltrain/mainline",
        "/changes",
    ]
    for width, height in viewports:
        tctx = browser.new_context(
            viewport={"width": width, "height": height},
            has_touch=True,
        )
        tpage = tctx.new_page()
        _attach_page_error_listeners(tpage, errors)
        for route in routes:
            tpage.goto(f"{base_url}{route}", wait_until="networkidle")
            sw = tpage.evaluate("document.documentElement.scrollWidth")
            assert sw <= width + 1, (
                f"Overflow at {width}x{height} on {route}: scrollWidth={sw}"
            )
            bad_inputs = tpage.evaluate(
                """() => Array.from(
                    document.querySelectorAll(
                        'input:not([type="checkbox"]), select, textarea'
                    )
                )
                    .map((el) => {
                        const r = el.getBoundingClientRect();
                        if (r.width === 0 || r.height === 0) return null;
                        const fs = parseFloat(
                            window.getComputedStyle(el).fontSize
                        );
                        return fs < 15.9
                            ? {tag: el.tagName, cls: el.className, fs}
                            : null;
                    })
                    .filter(Boolean)"""
            )
            assert not bad_inputs, (
                f"Input/select font-size < 16px at {width}x{height} on "
                f"{route}: {bad_inputs}"
            )
            small_targets = tpage.evaluate(
                """() => {
                    const sel = [
                        'button',
                        'summary',
                        'input:not([type="checkbox"])',
                        'select',
                        '[role="tab"]',
                        '[role="button"]',
                        '.bp-checkbox-label',
                        '.share-condense-label',
                        '.share-civic-link',
                        '.sim-preset-btn',
                        '.calm-nav-brand',
                        '.calm-nav-link',
                        '.site-footer-links a',
                        '.trip-footer-links a',
                        '.crumb a',
                        '.about-drawer-links a',
                        '.agency-links a',
                        '.agency-primary-btn',
                        '.agency-action-btn',
                        '.agency-line-title',
                        '.agency-report-sources-links a',
                        '.agencies-api-links a',
                        '.about-tier-link',
                        '.station-city-link',
                        '.explore-city-chip',
                        '.dir-chip',
                        '.loc-day-btn',
                        '.loc-copy-btn',
                        '.loc-near-link',
                        '.loc-spotlight-row',
                        '.near-station-link',
                        '.near-walk-link',
                        '.near-plan-btn',
                        '.near-gps-btn',
                        '.near-radius-btn',
                        '.near-mode-btn',
                        '.near-expand-btn',
                        '.near-agencies-link',
                        '.lookup-gps-btn',
                        '.line-stop-link',
                        '.soft-chip.chip-action',
                        '.link.empty-link',
                        '.scale-freshness-link',
                        'a.change-pill',
                        '.pin-btn',
                        '.quick-action-btn',
                        '.watchlist-edit-btn',
                        '.watchlist-clear-btn',
                        '.watchlist-remove-btn',
                        '.watchlist-item-link',
                        '.changes-action-btn',
                        '.changes-copy-btn',
                        '.changes-agency-link',
                        '.changes-card-link',
                    ].join(', ');
                    const out = [];
                    for (const el of document.querySelectorAll(sel)) {
                        if (el.classList.contains('skip-link')) continue;
                        if (el.closest('.sr-only')) continue;
                        const st = window.getComputedStyle(el);
                        if (st.display === 'none' || st.visibility === 'hidden')
                            continue;
                        const r = el.getBoundingClientRect();
                        if (r.width === 0 || r.height === 0) continue;
                        if (r.width < 43.5 || r.height < 43.5) {
                            out.push({
                                tag: el.tagName,
                                cls: el.className,
                                text: (el.textContent || '')
                                    .trim()
                                    .slice(0, 30),
                                w: Math.round(r.width * 10) / 10,
                                h: Math.round(r.height * 10) / 10,
                            });
                        }
                    }
                    return out;
                }"""
            )
            assert not small_targets, (
                f"Sub-44x44 touch targets at {width}x{height} on {route}: "
                f"{small_targets}"
            )

        if width == 390 and height == 844:
            tpage.goto(f"{base_url}/explore", wait_until="networkidle")
            first_top = tpage.locator("a.explore-station-card").first
            card_box = first_top.bounding_box()
            assert card_box and card_box["y"] < 700, (
                f"First /explore card should appear above fold, got {card_box}"
            )
            toggle = tpage.locator(".explore-mobile-filter-toggle")
            assert toggle.is_visible(), (
                "Missing mobile Filters & sort toggle on 390px /explore"
            )
            toggle.click()
            assert (
                tpage.locator("#explore-secondary-filters.is-open").count() == 1
            ), "Clicking mobile filter toggle should expand filters"

        if width == 320:
            tpage.goto(f"{base_url}/", wait_until="networkidle")
            sub_box = tpage.locator(".hero-subtitle").bounding_box()
            assert sub_box and sub_box["height"] <= 62, (
                f"Expected 320px hero subtitle <= 3 lines, got {sub_box}"
            )

            tpage.goto(
                f"{base_url}/station/ussfo-mlbr", wait_until="networkidle"
            )
            tpage.locator("button.sb-line-head-btn").first.click()
            tpage.wait_for_selector(".sb-current-row", timeout=10000)
            verify_mobile_station_card_layout(tpage, "/station/ussfo-mlbr", 320)

            tpage.goto(f"{base_url}/agency/caltrain", wait_until="networkidle")
            assert tpage.locator(".agency-lines-mobile").is_visible(), (
                "Expected mobile agency cards at 320px on /agency/caltrain"
            )
            assert not tpage.locator(".agency-lines-table-wrap").is_visible(), (
                "Desktop agency table must be hidden at 320px"
            )

            tpage.goto(
                f"{base_url}/line/caltrain/mainline", wait_until="networkidle"
            )
            assert not tpage.locator(".line-strip-card").is_visible(), (
                "Desktop horizontal SVG strip must be hidden at 320px"
            )
            assert tpage.locator(".line-mobile-legend").is_visible(), (
                "Compact mobile ring/skip legend must be visible at 320px"
            )
            assert tpage.locator(".line-spine-card").is_visible(), (
                "Vertical .line-rail spine must stay visible at 320px"
            )

        tctx.close()

    # Windows High Contrast / forced-colors emulation
    hc_ctx = browser.new_context(
        viewport={"width": 1280, "height": 800},
        forced_colors="active",
    )
    hc_page = hc_ctx.new_page()
    _attach_page_error_listeners(hc_page, errors)
    for route in [
        "/",
        near_route,
        "/station/ussfo-mlbr",
        "/trip/ussfo-embr/ussfo-daly",
        "/location/usoak",
        "/agencies",
        "/agency/caltrain",
        "/line/caltrain/mainline",
        "/changes",
        "/design",
    ]:
        hc_page.goto(f"{base_url}{route}", wait_until="networkidle")
        if route == "/station/ussfo-mlbr":
            hc_page.locator("button.sb-line-head-btn").first.click()
            hc_page.wait_for_selector(".sb-current-row", timeout=10000)
        if route == "/agencies":
            bar_border = hc_page.evaluate(
                """() => {
                    const seg = document.querySelector('.agency-grade-seg');
                    if (!seg) return null;
                    const cs = window.getComputedStyle(seg);
                    return {
                        w: cs.borderTopWidth,
                        rectW: seg.getBoundingClientRect().width,
                    };
                }"""
            )
            assert (
                bar_border
                and bar_border["rectW"] > 0
                and bar_border["w"] != "0px"
            ), f"Expected forced-colors border on grade seg: {bar_border}"
        hc_sw = hc_page.evaluate(
            "document.documentElement.scrollWidth <= window.innerWidth + 1"
        )
        assert hc_sw, f"Overflow under forced-colors on {route}"
    hc_ctx.close()


def verify_wave2_interactive_regressions(
    page: sync_api.Page,
    base_url: str,
    browser: sync_api.Browser,
) -> None:
    """Verifies Share drawer, StationBoard, BadgePlayground, offline.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
        browser: Browser instance for isolated offline-route tests.
    """
    # 1. ShareEmbedDrawer: panel class, micro lockup guard, condense, service
    page.goto(f"{base_url}/station/ussfo-mlbr", wait_until="networkidle")
    page.locator(
        'summary:has-text("Use This Evidence — Cite, Share & Act")'
    ).click()
    page.wait_for_selector(".share-drawer .formula-panel", timeout=10000)
    drawer = page.locator(".share-drawer")
    drawer.locator("summary.share-embed-subdrawer-summary").click()
    page.wait_for_selector(".share-preview-box svg", timeout=10000)
    selects = drawer.locator("select.share-select")
    assert selects.count() == 4, (
        f"Expected 4 Share selects (incl. Service) on Millbrae, "
        f"got {selects.count()}"
    )
    selects.nth(1).select_option("bottom")
    assert selects.nth(2).locator('option[value="micro"]').is_disabled(), (
        "Size 'micro' must be disabled for bottom lockup in Share drawer"
    )
    drawer.locator('.share-condense-label input[type="checkbox"]').uncheck()
    html_snippet = drawer.locator(
        '[data-snippet="html"] .share-snippet-code'
    ).inner_text()
    assert (
        "condense=0" in html_snippet
        and "wd_sub=" in html_snippet
        and "&amp;" in html_snippet
    ), (
        f"Expected escaped URL params with condense=0 and wd_sub= in HTML: "
        f"{html_snippet!r}"
    )
    selects.nth(3).select_option("caltrain")
    link_snippet = drawer.locator(
        '[data-snippet="link"] .share-snippet-code'
    ).inner_text()
    assert "service=caltrain" in link_snippet, (
        f"Expected service=caltrain in canonical Share URL: {link_snippet!r}"
    )
    testimony_snippet = drawer.locator(
        '[data-snippet="testimony"] .share-snippet-code'
    ).inner_text()
    assert "not ridership demand or route viability" in testimony_snippet, (
        f"Missing interpretation boundary in station testimony: "
        f"{testimony_snippet!r}"
    )

    # Case-insensitive ?service= parameter matching in TripTierView
    page.goto(
        f"{base_url}/trip/jpkyo-kyo/jptyo-tyo?service=KODAMA",
        wait_until="networkidle",
    )
    assert "41.5" in page.inner_text("body"), (
        "Expected uppercase ?service=KODAMA to activate Kodama 41.5m tier"
    )

    # 2. StationBoard: full line aria-label, empty line filter + focus, CSV BOM
    page.goto(f"{base_url}/station/ussfo-mlbr", wait_until="networkidle")
    line_group = page.locator('[aria-label="Filter by transit line"]')
    line_btns = line_group.locator('button[aria-label^="Filter by "]')
    assert line_btns.count() >= 2, (
        "Expected accessible 'Filter by ...' line filter buttons"
    )
    first_btn = line_btns.first
    first_label = first_btn.get_attribute("aria-label") or ""
    assert "line" in first_label.lower(), (
        f"Line filter button aria-label should read naturally: {first_label!r}"
    )
    first_btn.click()
    sb_search = page.locator(".sb-search-input")
    sb_search.fill("ZzzNoSuchStation999")
    page.wait_for_selector(".sb-empty-line-wrap", timeout=5000)
    page.get_by_role("button", name="Clear line filter", exact=True).click()
    page.wait_for_function(
        "!document.querySelector('.sb-empty-line-wrap') && "
        "document.activeElement !== null && "
        "document.activeElement !== document.body",
        timeout=5000,
    )
    sb_search.fill("")

    with page.expect_download() as dl_all:
        page.get_by_role("button", name="Export CSV", exact=True).click()
    all_csv_path = dl_all.value.path()
    assert all_csv_path is not None
    all_lines_count = len(pathlib.Path(all_csv_path).read_text().splitlines())

    first_btn.click()
    with page.expect_download() as dl_filtered:
        page.get_by_role("button", name="Export CSV", exact=True).click()
    filt_csv_path = dl_filtered.value.path()
    assert filt_csv_path is not None
    filt_csv = pathlib.Path(filt_csv_path).read_text(encoding="utf-8")
    assert filt_csv.startswith("\ufeff"), (
        "Station CSV export must start with BOM"
    )
    filt_lines_count = len(filt_csv.splitlines())
    assert 2 <= filt_lines_count < all_lines_count, (
        f"Filtered line CSV should have fewer rows ({filt_lines_count}) than "
        f"all lines ({all_lines_count})"
    )

    # 3. BadgePlayground: Station & Trip live badge pickers + Custom grades tab
    page.goto(f"{base_url}/design", wait_until="networkidle")
    embed_code = page.locator(".bp-embed-code").first
    station_tab = page.get_by_role("tab", name="Station badge", exact=True)
    assert station_tab.get_attribute("aria-selected") == "true", (
        "Expected Station badge tab active by default on /design"
    )
    sync_api.expect(embed_code).to_contain_text("/badge/station/")

    page.get_by_role("tab", name="Trip badge", exact=True).click()
    sync_api.expect(embed_code).to_contain_text("/badge/trip/")

    page.get_by_role("tab", name="Custom grades", exact=True).click()
    bp_selects = page.locator("select.bp-select")
    sync_api.expect(bp_selects).to_have_count(5)
    wd_option_values = bp_selects.nth(0).evaluate(
        "el => Array.from(el.options).map(o => o.value)"
    )
    assert "F★" in wd_option_values, (
        f"Missing 'F★' in BadgePlayground grade options: {wd_option_values!r}"
    )
    bp_selects.nth(2).select_option("bottom")
    assert bp_selects.nth(3).locator('option[value="micro"]').is_disabled(), (
        "BadgePlayground must disable 'micro' for bottom lockup"
    )
    bp_selects.nth(2).select_option("stack_right")
    assert bp_selects.nth(3).locator('option[value="micro"]').is_disabled(), (
        "BadgePlayground must disable 'micro' for stack_right lockup"
    )
    assert bp_selects.nth(4).is_disabled(), (
        "BadgePlayground must disable width alignment for stack_right"
    )
    bp_selects.nth(2).select_option("right")
    bp_selects.nth(0).select_option("A")
    bp_selects.nth(1).select_option("C")
    assert bp_selects.nth(4).is_disabled(), (
        "BadgePlayground must disable width alignment when uncondensed"
    )
    bp_selects.nth(0).select_option("A★")
    bp_selects.nth(1).select_option("—")
    with page.expect_download() as svg_dl:
        page.get_by_role("button", name="Download SVG", exact=True).click()
    assert (
        svg_dl.value.suggested_filename
        == "waitgrade-A-247-none-right-standard.svg"
    ), f"Unexpected SVG download filename: {svg_dl.value.suggested_filename!r}"

    # 4. client-index.ts offline & retry without poisoning session or looping
    off_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    off_page = off_ctx.new_page()

    def abort_index(route: sync_api.Route) -> None:
        route.abort()

    off_page.route("**/data/v1/client-index.json", abort_index)
    off_page.goto(f"{base_url}/", wait_until="domcontentloaded")
    off_page.wait_for_selector(
        '.lookup-error--index[role="alert"]', timeout=10000
    )
    off_page.unroute("**/data/v1/client-index.json")
    off_page.locator(".lookup-retry-btn").click()
    off_page.wait_for_function(
        "!document.querySelector('.lookup-error--index')", timeout=10000
    )
    off_page.locator("#lookup-origin").click()
    off_page.locator("#lookup-origin").fill("Embarcadero")
    off_page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )

    # Verify StationBoard keystrokes do not loop index fetches
    fetch_count = 0

    def count_abort_index(route: sync_api.Route) -> None:
        nonlocal fetch_count
        fetch_count += 1
        route.abort()

    off_page.route("**/data/v1/client-index.json", count_abort_index)
    off_page.goto(
        f"{base_url}/station/ussfo-mlbr", wait_until="domcontentloaded"
    )
    sb_box = off_page.locator(".sb-search-input")
    sb_box.wait_for(state="visible", timeout=10000)
    sb_box.click()
    sb_box.type("NoDirect99", delay=20)
    off_page.wait_for_selector('.index-load-error[role="alert"]', timeout=10000)
    assert fetch_count == 1, (
        f"Expected 1 index fetch attempt despite typing, got {fetch_count}"
    )
    off_page.unroute("**/data/v1/client-index.json")
    off_page.locator(".index-retry-btn").click()
    off_page.wait_for_function(
        "!document.querySelector('.index-load-error')", timeout=10000
    )
    off_ctx.close()


def verify_wave3_features(page: sync_api.Page, base_url: str) -> None:
    """Verifies Wave 3 rider UX, search ambiguity, hubs, and advocate tools.

    Args:
        page: Active Playwright page instance.
        base_url: Base origin of the running WaitGrade server.
    """
    # 1. Home: 10-metro scope, empty inputs, hatched — tile, ambiguity & pills
    page.goto(f"{base_url}/", wait_until="networkidle")
    home_text = page.inner_text("body")
    assert "10 North American metros" in home_text, (
        "Expected 10-metro copy on /"
    )
    assert "47 official" in home_text, "Expected 47-feed copy on /"
    assert "fixed-route" in home_text.lower(), (
        "Expected fixed-route scope note on /"
    )
    orig_input = page.locator("#lookup-origin")
    dest_input = page.locator("#lookup-dest")
    assert orig_input.input_value() == "", (
        "Expected empty initial origin input on /"
    )
    assert dest_input.input_value() == "", (
        "Expected empty initial dest input on /"
    )
    assert page.locator(".scale-tile.is-hatched").count() == 1, (
        "Expected hatched — tile in / grade strip"
    )
    scale_strip_text = page.locator(".scale-strip").inner_text()
    for required_scale in ["Limited", "Infrequent", "strictly below F"]:
        assert required_scale in scale_strip_text, (
            f"Missing {required_scale!r} in / scale strip"
        )
    assert "Inconvenient" not in home_text and "Poor" not in home_text, (
        "Unexpected legacy grade terms 'Inconvenient'/'Poor' on /"
    )
    assert "inconvenient" not in home_text.lower(), (
        "Unexpected 'inconvenient' copy on /"
    )
    assert not re.search(r"\bpoor\b", home_text, re.I), (
        "Unexpected 'poor' copy on /"
    )

    orig_input.click()
    orig_input.fill("Union Station")
    page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )
    city_pills = page.locator("#lookup-origin-list .lookup-city-pill")
    assert city_pills.count() >= 2, (
        "Expected >= 2 City/Metro pills for ambiguous 'Union Station'"
    )
    orig_input.press("Enter")
    assert page.url.rstrip("/") == base_url.rstrip("/"), (
        "Ambiguous 'Union Station' must require explicit dropdown pick"
    )
    orig_input.press("Escape")

    examples = page.locator(".lookup-example-chip")
    assert examples.count() >= 3, "Expected >= 3 cross-metro example pills"
    examples.first.click()
    page.wait_for_url("**/trip/**", timeout=10000)

    # 2. Explore URL-synced ?region= & ?agency= + Broadway weekend trips
    page.goto(
        f"{base_url}/explore?region=bay-area&agency=caltrain",
        wait_until="networkidle",
    )
    agency_sel = page.locator('select[aria-label="Filter by agency"]')
    assert agency_sel.input_value() == "caltrain", (
        f"Expected ?agency=caltrain synced, got {agency_sel.input_value()!r}"
    )
    assert page.locator(".explore-station-card svg").count() >= 1, (
        "Expected WaitGrade badges on /explore station cards"
    )
    explore_search = page.get_by_label("Search station name, city, or agency")
    explore_search.fill("Broadway")
    page.wait_for_function(
        "document.body.innerText.includes('Weekends only')",
        timeout=10000,
    )
    station_map, _, _ = _load_compiled_resolvers()
    bway_slug = station_map["ussfo-bway"]
    bway_trips = page.locator(
        f'a.explore-station-card[href="/station/{bway_slug}"] '
        ".explore-station-trips"
    ).inner_text()
    assert "Weekends only" in bway_trips and "WE" in bway_trips, (
        "Expected 'Weekends only · N WE trains' on Broadway card, "
        f"got {bway_trips!r}"
    )
    explore_search.fill("")
    agency_sel.select_option("ALL")
    page.wait_for_function(
        "!window.location.search.includes('agency=')", timeout=10000
    )

    page.goto(
        f"{base_url}/explore?region=bay-area&mode=rail",
        wait_until="networkidle",
    )
    rail_btn = page.get_by_role("button", name="Commuter & Rail")
    assert rail_btn.get_attribute("aria-pressed") == "true", (
        "Expected ?mode=rail to activate Commuter & Rail mode filter"
    )
    page.wait_for_function(
        "window.location.search.includes('mode=RAIL')", timeout=10000
    )

    # 3. Trip Wave 3 UI: avg wait cue, Evening, synced WD|WE, Share, Testimony
    page.goto(
        f"{base_url}/trip/usbrl-ctburlingame/ussjc-snv",
        wait_until="networkidle",
    )
    assert page.locator(".trip-avg-wait-cue").count() >= 1, (
        "Expected plain-English avg wait cue on trip page"
    )
    periods_drawer = page.locator(".trip-periods-details")
    assert periods_drawer.get_attribute("open") is None, (
        "Expected .trip-periods-details collapsed by default"
    )
    periods_drawer.locator("summary").click()
    trip_text = page.inner_text("body")
    trip_lower = trip_text.lower()
    assert "Evening" in trip_text and "19:00\u201323:00" in trip_text, (
        "Expected unified Evening (19:00-23:00) breakdown on trip page"
    )
    assert (
        "saturday by time of day" in trip_lower
        or "sunday by time of day" in trip_lower
    ), "Expected structured weekend time-of-day section on trip page"
    symbol_key = page.locator(".trip-symbol-key").inner_text()
    assert "~2\u00d7 avg wait" in symbol_key, symbol_key
    assert "\u00bd" not in symbol_key, symbol_key
    explain_title = page.locator("h3.trip-explain-title")
    page.get_by_role("button", name="Saturday", exact=True).click()
    assert explain_title.inner_text().startswith("Why Weekend"), (
        "Expected explainer to sync to WE when Saturday is selected"
    )
    page.get_by_role("button", name="Weekday", exact=True).click()
    assert explain_title.inner_text().startswith("Why Weekday"), (
        "Expected explainer to sync back to WD when Weekday is selected"
    )

    target_details = page.locator("details.planner-target-details")
    assert target_details.count() == 1, (
        "Expected collapsible What-If Schedule Simulator block"
    )
    assert target_details.get_attribute("open") is None, (
        "What-If Schedule Simulator should be collapsed by default"
    )
    target_summary = page.locator("summary.planner-target-summary")
    assert "What-If Schedule Simulator" in target_summary.inner_text(), (
        "Expected 'What-If Schedule Simulator' in .planner-target-summary"
    )
    target_summary.click()
    assert target_details.get_attribute("open") is not None, (
        "What-If Schedule Simulator should expand when clicked"
    )
    assert page.locator(".trip-explain-block a[href]").count() == 0, (
        "Expected zero advocacy/comment links inside .trip-explain-block"
    )

    main_box = page.locator(".trip-header-main").bounding_box()
    badge_box = page.locator(".trip-header-badge").bounding_box()
    assert main_box is not None and badge_box is not None, (
        "Expected .trip-header-main and .trip-header-badge bounding boxes"
    )
    assert badge_box["x"] >= main_box["x"] + main_box["width"] - 2, (
        f"Overall grade badge should stay right-aligned: "
        f"{badge_box} vs {main_box}"
    )
    assert badge_box["y"] < main_box["y"] + main_box["height"], (
        f"Overall grade badge should stay aligned with header row: "
        f"{badge_box} vs {main_box}"
    )

    assert page.locator(".trip-card-footer button.trip-csv-btn").is_visible(), (
        "Expected visible Export CSV button in trip card footer"
    )
    assert page.locator(
        ".trip-card-footer button.trip-print-btn"
    ).is_visible(), "Expected visible Print Brief button in trip card footer"
    page.locator(".trip-card-footer button.trip-share-btn").click()
    page.wait_for_selector("details.share-drawer[open]", timeout=10000)
    assert (
        page.locator("details.share-embed-subdrawer").get_attribute("open")
        is None
    ), "Expected Zone 2 embed subdrawer collapsed by default"
    assert page.locator(".share-snippet-code:visible").count() == 2, (
        "Expected 2 visible Zone 1 snippets while Zone 2 is closed"
    )
    page.locator(".share-drawer summary.share-embed-subdrawer-summary").click()
    page.wait_for_selector(".share-preview-box svg", timeout=10000)
    assert page.locator(".share-snippet-code").count() == 5, (
        "Expected 5 Share/Cite snippets total including Testimony"
    )
    testimony = page.locator(
        '.share-drawer [data-snippet="testimony"] .share-snippet-code'
    ).inner_text()
    assert (
        "Spec v0.3" in testimony
        and "Scheduled service only" in testimony
        and "not ridership demand or route viability" in testimony
    ), f"Unexpected trip Testimony citation: {testimony!r}"
    _assert_zone3_civic_links(
        page.locator(".share-drawer"),
        ["caltrain.com", "seamlessbayarea.org"],
        "/trip/usbrl-ctburlingame/ussjc-snv",
    )

    # 4. Multi-tier hub, prominent other stations, location, & dead-end recovery
    page.goto(f"{base_url}/station/uswas-was", wait_until="networkidle")
    assert "Washington Union Station" in page.inner_text("body")
    assert page.locator(".station-tier-chip").count() >= 2, (
        "Expected per-tier/service summary chips on USWAS-WAS hub"
    )
    assert page.locator("button.station-share-btn").is_visible(), (
        "Expected visible Share / Cite button in station hero"
    )

    page.goto(f"{base_url}/station/cator-un", wait_until="networkidle")
    assert "Toronto Union Station" in page.inner_text("body"), (
        "Expected 'Toronto Union Station' on /station/cator-un"
    )

    page.goto(f"{base_url}/station/ussjc-snv", wait_until="networkidle")
    board_search = page.locator(".sb-search-input")
    board_search.fill("Embarcadero")
    page.wait_for_selector(".sb-other-prominent", timeout=10000)
    assert "OTHER REACHABLE STATIONS" in page.inner_text(".sb-other-prominent")

    page.goto(f"{base_url}/location/usoak", wait_until="networkidle")
    loc_text = page.inner_text("body")
    assert "Explore all" in loc_text, (
        "Expected 'Explore all [Region]' link on /location/*"
    )
    assert page.locator(".station-dir-card svg").count() >= 1, (
        "Expected WaitGrade badges on /location/* cards"
    )

    # Unreachable pair returns 404 and links sources, station hubs, & lookup
    ctb_slug = station_map["usbrl-ctburlingame"]
    nyp_slug = station_map["usnyc-nyp"]
    dead_url = f"{base_url}/trip/{ctb_slug}/{nyp_slug}"
    dead_errors: list[str] = []
    dead_page = page.context.new_page()
    _attach_page_error_listeners(
        dead_page, dead_errors, allowed_404_urls=(dead_url,)
    )
    dead_resp = dead_page.goto(dead_url, wait_until="networkidle")
    assert dead_resp is not None and dead_resp.status == 404, (
        f"Expected 404 for unreachable {dead_url}, "
        f"got {dead_resp.status if dead_resp else None}"
    )
    dead_html = dead_page.content()
    assert "/agencies" in dead_html
    assert f"/station/{ctb_slug}" in dead_html
    assert f"/station/{nyp_slug}" in dead_html
    assert dead_page.locator("#lookup-origin").count() == 1
    assert not dead_errors, (
        f"Unexpected errors on intentional 404 page {dead_url}: {dead_errors}"
    )
    dead_page.close()

    # Spot-check newly covered E2E metros (DC-Bal, Philly, LA)
    for route, needle in [
        ("/trip/uswas-was/usbal-bal", "Baltimore Penn"),
        ("/trip/usphl-frk/usphl-nrg", "NRG Station"),
        ("/trip/uslax-7mc/uslax-noho", "North Hollywood"),
        ("/station/usphl-phl", "Philadelphia 30th St"),
        ("/station/uslax-lax", "Los Angeles Union"),
    ]:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        assert needle in page.inner_text("body"), (
            f"Expected {needle!r} on {route}"
        )


def verify_agencies_directory(page: sync_api.Page, base_url: str) -> None:
    """Verifies /agencies filtering, drawers, and /explore?agency= links.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
    """
    page.goto(
        f"{base_url}/agencies?region=boston&mode=FERRY",
        wait_until="networkidle",
    )
    status_text = page.locator(".agencies-status-text").inner_text()
    assert "Showing 1 of 47" in status_text, (
        f"Expected 1 Boston ferry feed, got: {status_text!r}"
    )
    assert page.locator("#mbta").count() == 1
    assert page.locator("#bart").count() == 0

    page.goto(f"{base_url}/agencies", wait_until="networkidle")
    assert page.locator("article.agency-card[id]").count() >= 47
    assert page.locator("#tokaido-shinkansen").count() == 1
    search = page.locator("#agencies-search-input")
    search.fill("Caltrain")
    page.wait_for_function(
        "document.querySelector('.agencies-status-text')"
        "?.textContent?.includes('Showing 1 of 47')",
        timeout=10000,
    )
    assert page.locator("#caltrain").count() == 1
    caltrain_card = page.locator("#caltrain")
    caltrain_text = caltrain_card.inner_text().lower()
    assert "included" in caltrain_text
    assert "excluded" in caltrain_text
    caltrain_card.locator("details.agency-drawer summary").click()
    assert "Peninsula Corridor" in (
        caltrain_card.locator(".agency-drawer-panel").inner_text()
    )

    page.locator("button.agency-reset-btn").click()
    page.wait_for_function(
        "document.querySelector('.agencies-status-text')"
        "?.textContent?.includes('Showing 47 of 47')",
        timeout=10000,
    )

    mbta_cta = page.locator("#mbta a.agency-primary-btn")
    mbta_cta.click()
    page.wait_for_function(
        "window.location.pathname.startsWith('/explore')"
        " && window.location.search.includes('region=boston')"
        " && window.location.search.includes('agency=mbta')",
        timeout=15000,
    )
    page.wait_for_selector("a.explore-station-card", timeout=10000)
    assert page.locator("a.explore-station-card").count() >= 5, (
        "Expected MBTA stations when navigating from /agencies#mbta"
    )

    page.goto(
        f"{base_url}/agencies?mode=METRO",
        wait_until="networkidle",
    )
    assert page.locator("#path").count() == 1, (
        "Expected PATH to appear under METRO filter"
    )
    assert page.locator("#rem").count() == 1, (
        "Expected REM to appear under METRO filter"
    )

    page.goto(f"{base_url}/agencies", wait_until="networkidle")
    amtrak_cta = page.locator("#amtrak a.agency-primary-btn")
    amtrak_cta.click()
    page.wait_for_function(
        "window.location.pathname.startsWith('/explore')"
        " && window.location.search.includes('agency=amtrak')",
        timeout=15000,
    )
    assert "region=national" not in page.evaluate("window.location.search"), (
        "Amtrak CTA must not restrict cross-region hubs with region=national"
    )
    page.wait_for_selector("a.explore-station-card", timeout=10000)
    assert page.locator("a.explore-station-card").count() >= 10, (
        "Expected Amtrak stations when navigating from /agencies#amtrak"
    )

    page.goto(
        f"{base_url}/explore?region=nyc&agency=mta-subway",
        wait_until="networkidle",
    )
    page.wait_for_selector("a.explore-station-card", timeout=10000)
    assert "agency=mta-subway" in page.evaluate("window.location.search"), (
        "Expected canonical ?agency=mta-subway to persist in /explore URL"
    )
    assert page.locator("a.explore-station-card").count() >= 10, (
        "Expected NYC Subway stations for ?agency=mta-subway"
    )


def _sample_populated_changelog_json() -> str:
    """Returns a populated Wave 6 ChangelogData JSON fixture for E2E tests."""
    station_map, _, _ = _load_compiled_resolvers()
    embr_uuid = station_map["ussfo-embr"]
    oak12_uuid = station_map["usoak-12th"]
    embr_oak_key = f"{embr_uuid}__{oak12_uuid}"
    embr_oak_slug = f"{embr_uuid}/{oak12_uuid}"
    payload = {
        "schemaVersion": 1,
        "specVersion": "0.3",
        "lastCheckedAt": "2026-12-10T09:00:00.000Z",
        "lastChangedAt": "2026-12-10T09:00:00.000Z",
        "feedsCheckedCount": 47,
        "quietUpdatesCount": 0,
        "windowDays": 7,
        "summary": {
            "upgrades": 1,
            "downgrades": 1,
            "headwayShifts": 0,
            "coverageChanges": 1,
            "feedRefreshes": 0,
            "feedErrors": 0,
            "activeFeedIds": ["bart", "caltrain"],
        },
        "days": [
            {
                "date": "2026-12-10",
                "updatedAt": "2026-12-10T09:00:00.000Z",
                "triggers": ["gtfs-refresh", "config-update"],
                "totals": {
                    "upgrades": 1,
                    "downgrades": 1,
                    "headwayShifts": 0,
                    "corridorChanges": 2,
                    "stationChanges": 0,
                    "coverageChanges": 1,
                    "feedRefreshes": 0,
                    "feedErrors": 0,
                    "quietUpdates": 0,
                },
                "corridorChanges": [
                    {
                        "id": f"corridor:{embr_oak_key}:we",
                        "tier": 1,
                        "kind": "grade-up",
                        "tripKey": embr_oak_key,
                        "tripSlug": embr_oak_slug,
                        "originName": "Embarcadero",
                        "destName": "12th St Oakland",
                        "distanceTier": "Urban",
                        "region": "bay-area",
                        "feedIds": ["bart"],
                        "operators": ["BART"],
                        "modes": ["METRO"],
                        "period": "we",
                        "driverDay": "sunday",
                        "before": "F",
                        "after": "D",
                        "prevHEff": 52.0,
                        "nextHEff": 28.0,
                        "deltaHEff": -24.0,
                        "prevDate": "2026-12-06",
                        "nextDate": "2026-12-13",
                        "trigger": "gtfs-refresh",
                        "date": "2026-12-10",
                    },
                    {
                        "id": "corridor:usbrl-ctburlingame__ussjc-snv:wd",
                        "tier": 1,
                        "kind": "grade-down",
                        "tripKey": "usbrl-ctburlingame__ussjc-snv",
                        "tripSlug": "usbrl-ctburlingame/ussjc-snv",
                        "originName": "Burlingame",
                        "destName": "Sunnyvale",
                        "distanceTier": "Regional",
                        "region": "bay-area",
                        "feedIds": ["caltrain"],
                        "operators": ["Caltrain"],
                        "modes": ["RAIL"],
                        "period": "wd",
                        "driverDay": "weekday",
                        "before": "B",
                        "after": "C",
                        "prevHEff": 14.0,
                        "nextHEff": 19.5,
                        "deltaHEff": 5.5,
                        "prevDate": "2026-12-02",
                        "nextDate": "2026-12-09",
                        "trigger": "config-update",
                        "date": "2026-12-10",
                    },
                ],
                "stationChanges": [],
                "lineChanges": [
                    {
                        "id": "line-removed:bart:OAK-AIR",
                        "tier": 3,
                        "kind": "line-removed",
                        "feedId": "bart",
                        "feedName": "BART",
                        "region": "bay-area",
                        "routeId": "OAK-AIR",
                        "routeShortName": "Beige",
                        "mode": "AP",
                        "wdTrips": 90,
                        "trigger": "gtfs-refresh",
                        "date": "2026-12-10",
                    }
                ],
                "feedRefreshes": [],
            }
        ],
        "recentHighlights": [],
        "recentChangedSlugs": {
            "stations": {},
            "trips": {
                embr_oak_key: {
                    "dir": "up",
                    "date": "2026-12-10",
                }
            },
        },
    }
    return json.dumps(payload)


def verify_changes_page(
    page: sync_api.Page,
    base_url: str,
    browser: sync_api.Browser,
) -> None:
    """Verifies /changes quiet & populated states, filters, CSV, and hooks.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
        browser: Active Playwright Chromium browser for isolated mock contexts.
    """
    # Cross-site hooks on / and /agencies
    page.goto(f"{base_url}/", wait_until="networkidle")
    freshness = page.locator('a.scale-freshness-link[href="/changes"]')
    assert freshness.count() == 1, "Missing Home freshness pulse link"
    assert "Verified" in freshness.inner_text()

    page.goto(f"{base_url}/agencies", wait_until="networkidle")
    assert (
        page.locator('.agencies-api-links a[href="/api/v1/changes"]').count()
        == 1
    ), "Missing /api/v1/changes link on /agencies"
    assert (
        page.locator('.agencies-api-links a[href="/changes.xml"]').count() == 1
    ), "Missing /changes.xml link on /agencies"

    # Real baseline /changes page (quiet-week or active state)
    page.goto(f"{base_url}/changes", wait_until="networkidle")
    trust = page.locator(".changes-trust-bar").inner_text()
    assert "Last verified:" in trust and "feeds checked" in trust
    assert "headway shifts" not in trust.lower(), trust
    assert page.locator('a[href="/changes.xml"]').count() >= 1
    assert (
        page.locator(".changes-quiet-banner").count() == 1
        or page.locator(".changes-day-section").count() >= 1
    ), "Expected quiet-week banner or active day sections on /changes"

    # Populated state via isolated route interception on /api/v1/changes
    fixture_json = _sample_populated_changelog_json()
    mock_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    mock_page = mock_ctx.new_page()

    def _fulfill_changes(route: sync_api.Route) -> None:
        route.fulfill(
            status=200,
            content_type="application/json",
            body=fixture_json,
        )

    mock_page.route("**/api/v1/changes", _fulfill_changes)
    mock_page.goto(f"{base_url}/changes", wait_until="networkidle")
    mock_page.wait_for_selector("article.changes-event-card", timeout=10000)

    body_text = mock_page.inner_text("main")
    assert "Embarcadero" in body_text and "12th St Oakland" in body_text
    assert "WaitGrade config update" in body_text
    assert "Suppressed" not in body_text
    assert mock_page.locator("details.changes-refreshes-drawer").count() == 0

    # URL-synced filters
    mock_page.locator(
        ".changes-region-rail button", has_text=re.compile("bay area", re.I)
    ).click()
    mock_page.locator("#changes-agency-select").select_option("bart")
    mock_page.locator(
        ".changes-chip-rail button", has_text="Upgrades ↑"
    ).click()
    mock_page.get_by_role("button", name="Grade changes", exact=True).click()
    mock_page.locator("#changes-search-input").fill("Embarcadero")
    mock_page.wait_for_function(
        "window.location.search.includes('region=bay-area')"
        " && window.location.search.includes('agency=bart')"
        " && window.location.search.includes('dir=up')"
        " && window.location.search.includes('type=grades')"
        " && window.location.search.includes('q=Embarcadero')",
        timeout=10000,
    )
    assert mock_page.locator("article.changes-event-card").count() == 1

    mock_page.locator("button.agency-reset-btn").click()
    mock_page.wait_for_function(
        "window.location.search === ''",
        timeout=10000,
    )
    assert mock_page.locator("article.changes-event-card").count() == 3

    # Copy citation
    copy_btn = mock_page.locator("button.changes-copy-btn").first
    copy_btn.click()
    assert "Copied citation" in copy_btn.inner_text()

    # Export CSV download
    with mock_page.expect_download() as dl_info:
        mock_page.locator('button:has-text("Export CSV")').click()
    dl = dl_info.value
    assert dl.suggested_filename == "waitgrade-changes-7d.csv"
    csv_path = dl.path()
    assert csv_path is not None
    raw_csv = pathlib.Path(csv_path).read_bytes()
    assert raw_csv.startswith(b"\xef\xbb\xbf"), "Expected UTF-8 BOM in CSV"
    csv_text = raw_csv.decode("utf-8-sig")
    assert "Date_UTC,Tier,Category,Kind,Subject,Agency" in csv_text
    assert "Embarcadero" in csv_text

    run_axe_checks(mock_page, "Populated /changes view")
    mock_ctx.close()

    # Populated mobile 320px and 390px layout check
    for mob_w, mob_h in [(320, 568), (390, 844)]:
        mctx = browser.new_context(
            viewport={"width": mob_w, "height": mob_h},
            has_touch=True,
        )
        mpage = mctx.new_page()
        mpage.route("**/api/v1/changes", _fulfill_changes)
        mpage.goto(f"{base_url}/changes", wait_until="networkidle")
        mpage.wait_for_selector("article.changes-event-card", timeout=10000)
        sw = mpage.evaluate("document.documentElement.scrollWidth")
        assert sw <= mob_w + 1, (
            f"Populated /changes overflow at {mob_w}x{mob_h}: scrollWidth={sw}"
        )
        mctx.close()


def _count_pdf_pages(pdf_bytes: bytes) -> int:
    """Counts pages in Chromium-generated PDF bytes via pure Python regex.

    Args:
        pdf_bytes: Raw PDF document bytes returned by Playwright `page.pdf()`.

    Returns:
        Number of pages detected in the PDF document.
    """
    assert pdf_bytes.startswith(b"%PDF-"), "Expected valid PDF header bytes"
    count_match = re.search(
        rb"<<[^>]{0,256}/Type\s*/Pages\b[^>]{0,256}/Count\s+(\d+)"
        rb"|<<[^>]{0,256}/Count\s+(\d+)[^>]{0,256}/Type\s*/Pages\b",
        pdf_bytes,
    )
    if count_match:
        return int(count_match.group(1) or count_match.group(2))
    return len(re.findall(rb"/Type\s*/Page\b", pdf_bytes))


def _assert_zone3_civic_links(
    drawer: sync_api.Locator,
    expected_domains: list[str],
    context_label: str,
) -> None:
    """Verifies Zone 3 civic links inside an open ShareEmbedDrawer.

    Args:
        drawer: Playwright locator targeting `.share-drawer`.
        expected_domains: Substrings expected among `.share-civic-link` hrefs.
        context_label: Label for assertion diagnostics.
    """
    drawer.locator(".share-civic-grid").wait_for(state="visible", timeout=10000)
    official_pill = drawer.locator(".share-civic-pill--official")
    advocacy_pill = drawer.locator(".share-civic-pill--advocacy")
    assert official_pill.count() >= 1, (
        f"Expected official agency channel pill on {context_label}"
    )
    assert advocacy_pill.count() >= 1, (
        f"Expected independent advocacy pill on {context_label}"
    )
    drawer_upper = drawer.inner_text().upper()
    assert "OFFICIAL AGENCY CHANNEL" in drawer_upper, (
        f"Missing OFFICIAL AGENCY CHANNEL label on {context_label}"
    )
    assert "INDEPENDENT ADVOCACY (NON-AFFILIATED)" in drawer_upper, (
        f"Missing INDEPENDENT ADVOCACY (NON-AFFILIATED) on {context_label}"
    )
    hrefs = [
        el.get_attribute("href") or ""
        for el in drawer.locator(".share-civic-link").all()
    ]
    assert len(hrefs) >= 2, f"Expected >= 2 civic links on {context_label}"
    assert all(h.startswith("https://") for h in hrefs), (
        f"Non-HTTPS civic link found on {context_label}: {hrefs!r}"
    )
    for domain in expected_domains:
        assert any(domain in h for h in hrefs), (
            f"Missing {domain!r} civic link on {context_label}: {hrefs!r}"
        )


def _assert_print_brief_provenance(
    page: sync_api.Page,
    context_label: str,
) -> None:
    """Asserts printed brief provenance and non-affiliation copy.

    Args:
        page: Active Playwright page to inspect under print media.
        context_label: Label for assertion diagnostics.
    """
    page.emulate_media(media="print")
    try:
        disclaimer = page.locator(".print-brief-footer-disclaimer")
        sync_api.expect(disclaimer).to_be_visible()
        disc_text = disclaimer.inner_text()
        for phrase in (
            "Independent project",
            "not affiliated with",
            "excludes real-time operations or fares",
        ):
            assert phrase in disc_text, (
                f"Missing print disclaimer {phrase!r} on {context_label}: "
                f"{disc_text!r}"
            )
        footer_body = page.locator(".print-brief-footer-body").inner_text()
        expected_boundary = (
            "WaitGrade measures scheduled frequency convenience for riders"
            "—not ridership demand or route viability"
        )
        assert expected_boundary in footer_body, (
            f"Missing print boundary copy on {context_label}: {footer_body!r}"
        )
    finally:
        page.emulate_media(media="null")


def verify_wave7_civic_and_simulator(
    page: sync_api.Page,
    base_url: str,
    browser: sync_api.Browser,
    errors: list[str],
) -> None:
    """Verifies Wave 7 civic links, ?sim=we:match simulator, 320px, and PDF.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
        browser: Browser instance for 320px mobile overflow checks.
        errors: Shared browser error list for console and page errors.
    """
    # 1. Zone 3 civic links on BAY station page (Millbrae: BART + Caltrain)
    page.goto(f"{base_url}/station/ussfo-mlbr", wait_until="networkidle")
    page.locator(
        'summary:has-text("Use This Evidence — Cite, Share & Act")'
    ).click()
    page.wait_for_selector("details.share-drawer[open]", timeout=10000)
    _assert_zone3_civic_links(
        page.locator(".share-drawer"),
        ["bart.gov", "caltrain.com", "seamlessbayarea.org"],
        "/station/ussfo-mlbr",
    )

    # 2. Wave 7 ?sim=we:match + baseline immutability + 1-page Letter PDF
    trip_path = "/trip/ussjc-rdw/ussjc-mtv"
    page.goto(f"{base_url}{trip_path}", wait_until="networkidle")
    sync_api.expect(page.locator(".trip-improvement-cue")).to_be_visible()
    assert page.locator(".trip-explain-block .share-civic-link").count() == 0
    assert page.locator(".trip-explain-block .share-civic-card").count() == 0
    assert page.locator(".trip-explain-block a[href]").count() == 0, (
        "Expected zero advocacy/comment links inside .trip-explain-block"
    )

    drawer_summary = page.locator(
        'summary:has-text("Use This Evidence — Cite, Share & Act")'
    )
    drawer_summary.click()
    page.wait_for_selector("details.share-drawer[open]", timeout=10000)
    _assert_zone3_civic_links(
        page.locator(".share-drawer"),
        ["caltrain.com", "seamlessbayarea.org"],
        trip_path,
    )
    drawer_summary.click()

    base_pdf_bytes = page.pdf(format="Letter")
    base_page_count = _count_pdf_pages(base_pdf_bytes)
    assert base_page_count == 1, (
        f"Expected 1-page Letter PDF for baseline {trip_path}, "
        f"got {base_page_count}"
    )
    _assert_print_brief_provenance(page, f"baseline {trip_path}")

    baseline_badge_html = page.locator(".trip-header-badge").inner_html()
    baseline_tiles_text = page.locator(".trip-split-tiles").inner_text()

    page.locator("summary.planner-target-summary").click()
    match_radio = page.get_by_role("radio", name="Match Weekday")
    if match_radio.count() == 0:
        page.locator(".trip-explain-block").get_by_role(
            "button", name="WE", exact=True
        ).click()
    match_radio.wait_for(state="visible", timeout=10000)
    match_radio.click()

    page.wait_for_function(
        "window.location.search.includes('sim=we%3Amatch') || "
        "window.location.search.includes('sim=we:match')",
        timeout=10000,
    )
    page.wait_for_selector(".sim-stage", timeout=10000)
    assert page.locator(".sim-stage").is_visible(), (
        "Expected visible .sim-stage after selecting Match Weekday"
    )
    assert page.locator(".trip-header-badge").inner_html() == (
        baseline_badge_html
    ), "Simulator altered baseline .trip-header-badge HTML"
    assert page.locator(".trip-split-tiles").inner_text() == (
        baseline_tiles_text
    ), "Simulator altered baseline .trip-split-tiles text"
    assert page.locator(".trip-explain-block a[href]").count() == 0, (
        "Expected zero advocacy/comment links inside active .trip-explain-block"
    )

    # 3. Reload ?sim=we:match -> auto-open, axe, 1-page Letter PDF, 320px
    sim_url = f"{base_url}{trip_path}?sim=we:match"
    page.goto(sim_url, wait_until="networkidle")
    target_details = page.locator("details.planner-target-details")
    assert target_details.get_attribute("open") is not None, (
        "Expected .planner-target-details to auto-open for ?sim=we:match"
    )
    page.wait_for_selector(".sim-stage", timeout=10000)
    assert page.locator(".sim-stage").is_visible(), (
        "Expected visible .sim-stage on ?sim=we:match reload"
    )
    run_axe_checks(page, "Trip ?sim=we:match simulator")

    pdf_bytes = page.pdf(format="Letter")
    page_count = _count_pdf_pages(pdf_bytes)
    assert page_count == 1, (
        f"Expected 1-page Letter PDF for ?sim=we:match, got {page_count}"
    )
    _assert_print_brief_provenance(page, f"{trip_path}?sim=we:match")

    page.locator(".trip-explain-block").get_by_role(
        "button", name="WD", exact=True
    ).click()
    page.wait_for_function(
        "!window.location.search.includes('sim=')",
        timeout=10000,
    )
    baseline_radio = page.locator(".sim-preset-group").get_by_role(
        "radio", name="Baseline"
    )
    sync_api.expect(baseline_radio).to_have_attribute("aria-checked", "true")

    mob_ctx = browser.new_context(
        viewport={"width": 320, "height": 800},
        has_touch=True,
    )
    mob_page = mob_ctx.new_page()
    _attach_page_error_listeners(mob_page, errors)
    mob_page.goto(sim_url, wait_until="networkidle")
    mob_page.wait_for_selector(".sim-stage", timeout=10000)
    sw = mob_page.evaluate("document.documentElement.scrollWidth")
    assert sw <= 320, (
        f"320px horizontal overflow on ?sim=we:match: scrollWidth={sw}"
    )
    mob_page.locator(
        'summary:has-text("Use This Evidence — Cite, Share & Act")'
    ).click()
    mob_page.wait_for_selector(".share-civic-grid", timeout=10000)
    sw_open = mob_page.evaluate("document.documentElement.scrollWidth")
    assert sw_open <= 320, (
        f"320px overflow with share drawer on ?sim=we:match: {sw_open}"
    )
    bad_wave7_targets = mob_page.evaluate(
        """() => Array.from(
            document.querySelectorAll('.sim-preset-btn, .share-civic-link')
        )
            .map((el) => {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) return null;
                return r.width < 43.5 || r.height < 43.5
                    ? {
                        cls: el.className,
                        w: Math.round(r.width * 10) / 10,
                        h: Math.round(r.height * 10) / 10,
                    }
                    : null;
            })
            .filter(Boolean)"""
    )
    assert not bad_wave7_targets, (
        f"Sub-44x44 Wave 7 mobile targets at 320px: {bad_wave7_targets}"
    )
    mob_ctx.close()


def run_browser_e2e(base_url: str) -> None:
    """Runs mobile layout and full interactive desktop feature checks.

    Args:
        base_url: Base origin of the running WaitGrade server.
    """
    chrome_path = "/usr/bin/google-chrome"
    executable_path = chrome_path if os.path.exists(chrome_path) else None

    with sync_api.sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
            executable_path=executable_path,
        )
        errors: list[str] = []

        # 1. Mobile 390x844 overflow + interactive checks
        mobile_ctx = browser.new_context(viewport={"width": 390, "height": 844})
        mobile_page = mobile_ctx.new_page()
        _attach_page_error_listeners(mobile_page, errors)

        for route in [
            "/",
            "/about",
            "/spec",
            "/agencies",
            "/agency/caltrain",
            "/line/caltrain/mainline",
            "/changes",
            "/design",
            "/explore",
            "/station/ussfo-mlbr",
            "/station/ussjc-snv",
            "/station/usnyc-tsq",
            "/location/usoak",
            "/trip/ussfo-embr/ussfo-daly",
            "/trip/usnyc-tsq/usnyc-usq",
            "/trip/jpkyo-kyo/jptyo-tyo",
            "/trip/ussjc-snv/uschi-jol",
            "/trip/ussfo-embr/ussjc-bery",
        ]:
            mobile_page.goto(f"{base_url}{route}", wait_until="networkidle")
            sw = mobile_page.evaluate("document.documentElement.scrollWidth")
            assert sw <= 392, (
                f"Mobile horizontal overflow on {route}: scrollWidth={sw}"
            )

        # Mobile Home search input width and untruncated option names
        mobile_page.goto(f"{base_url}/", wait_until="networkidle")
        mob_orig = mobile_page.locator("#lookup-origin")
        orig_box = mob_orig.bounding_box()
        assert orig_box and orig_box["width"] >= 260, (
            f"Mobile #lookup-origin too narrow: {orig_box}"
        )
        mob_orig.click()
        mob_orig.fill("Embarcadero")
        mobile_page.wait_for_selector(
            "#lookup-origin-list button[role='option']", timeout=10000
        )
        opt_overflows = mobile_page.evaluate(
            """() => Array.from(
                document.querySelectorAll(
                    '#lookup-origin-list .lookup-option-name'
                )
            ).map((el) => ({
                text: el.textContent || '',
                sw: el.scrollWidth,
                cw: el.clientWidth,
            }))"""
        )
        assert opt_overflows, "Expected search options on mobile /"
        for item in opt_overflows:
            assert item["sw"] <= item["cw"] + 2, (
                f"Option text truncated on mobile: {item}"
            )

        # Mobile station rail alignment on THIS STATION row
        for st_route in ["/station/ussjc-snv", "/station/usnyc-tsq"]:
            mobile_page.goto(f"{base_url}{st_route}", wait_until="networkidle")
            if st_route == "/station/ussjc-snv":
                assert (
                    mobile_page.locator("button.sb-line-head-btn").count() == 0
                ), "Single-line station must not render collapse button"
                assert (
                    mobile_page.locator(".sb-line-head-static").count() == 1
                ), "Missing .sb-line-head-static on single-line station"
            else:
                mobile_page.locator("button.sb-line-head-btn").first.click()
            mobile_page.wait_for_selector(".sb-current-row", timeout=10000)
            rail_stats = mobile_page.evaluate(
                """() => {
                    const cur = document.querySelector('.sb-current-row');
                    if (!cur) return null;
                    const panel =
                        cur.closest('.sb-line-panel') || cur.parentElement;
                    const curRail = cur.querySelector('.line-rail');
                    if (!panel || !curRail) return null;
                    const curBox = curRail.getBoundingClientRect();
                    const curCx = curBox.left + curBox.width / 2;
                    const others = Array.from(
                        panel.querySelectorAll('.line-table-row .line-rail')
                    ).map((el) => {
                        const r = el.getBoundingClientRect();
                        return r.left + r.width / 2;
                    });
                    return { curCx, others };
                }"""
            )
            assert rail_stats and rail_stats["others"], (
                f"Missing mobile rail elements on {st_route}: {rail_stats}"
            )
            cur_cx = rail_stats["curCx"]
            for other_cx in rail_stats["others"]:
                assert abs(cur_cx - other_cx) <= 1.0, (
                    f"Mobile rail misaligned on {st_route}: "
                    f"current={cur_cx} vs row={other_cx}"
                )
            verify_mobile_station_card_layout(mobile_page, st_route, 390)

        # Trip options click & grade explanation on /trip/jpkyo-kyo/jptyo-tyo
        mobile_page.goto(
            f"{base_url}/trip/jpkyo-kyo/jptyo-tyo", wait_until="networkidle"
        )
        assert mobile_page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on mobile trip page"
        )
        mobile_page.locator(".trip-periods-details > summary").click()
        kyoto_body = mobile_page.inner_text("body")
        assert "Trip options" in kyoto_body, "Missing 'Trip options' heading"
        assert "Best route" in kyoto_body, "Missing 'Best route' option"
        for expected_tok in ["AM Peak", "Midday", "PM Peak", "ride"]:
            assert expected_tok in kyoto_body, (
                f"Expected {expected_tok!r} on Kyoto -> Tokyo mobile view"
            )
        mobile_page.get_by_role(
            "button", name=re.compile(r"Kodama", re.I)
        ).first.click()
        mobile_page.wait_for_function(
            "window.location.search.includes('service=kodama')"
        )
        body_text = mobile_page.inner_text("body")
        assert "41.5" in body_text, (
            "Expected Kodama 41.5m wait after tier click"
        )
        for expected_tok in ["AM Peak", "Midday", "PM Peak", "ride"]:
            assert expected_tok in body_text, (
                f"Expected {expected_tok!r} on Kodama tier view"
            )

        mobile_page.locator(
            'summary:has-text("Use This Evidence — Cite, Share & Act")'
        ).click()
        mobile_page.locator(
            ".share-drawer summary.share-embed-subdrawer-summary"
        ).click()
        mobile_page.wait_for_selector(".share-preview-box svg", timeout=10000)
        assert mobile_page.locator(".share-preview-box svg").is_visible(), (
            "Share drawer preview SVG should be visible on mobile"
        )
        mob_overflow = mobile_page.evaluate(
            "document.documentElement.scrollWidth > window.innerWidth + 1"
        )
        assert not mob_overflow, (
            "Horizontal overflow detected on mobile with share drawer open"
        )

        mobile_ctx.close()
        print(
            "[browser-mobile] Passed 390x844 overflow, search width, "
            "station rail alignment, & multi-tier checks."
        )

        # 2. Desktop 1440x900 feature & UI verification
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        page = ctx.new_page()
        _attach_page_error_listeners(page, errors)

        # Home page: footer credit, removed UI items, tabbed Trip/Station
        page.goto(f"{base_url}/", wait_until="networkidle")
        home_text = page.inner_text("body")
        for forbidden in [
            "Doesn't run",
            "Explore all trips",
            "Print Signage",
            "Caltrain Strip",
            "BYO GTFS",
        ]:
            assert forbidden not in home_text, (
                f"Unexpected removed copy {forbidden!r} on Home"
            )
        assert page.locator("text=Try:").count() == 0, (
            "Quick-try chips should be removed from Home"
        )
        credit = page.locator('footer a[href="https://cprovias.com"]')
        assert credit.count() >= 1 and "Colton Provias" in (
            credit.first.inner_text()
        ), "Missing Colton Provias copyright link in footer"
        assert (
            page.locator('header.calm-nav a[href="/changes"]').count() == 0
        ), "Changes link should not be in top navbar"
        assert (
            page.locator('footer .site-footer-links a[href="/changes"]').count()
            == 1
        ), "Missing /changes link in site footer"
        src_link = page.locator(
            "footer .site-footer-links "
            'a[href="https://github.com/ColtonProvias/WaitGrade"]'
        )
        assert src_link.count() == 1 and "Source Code" in (
            src_link.first.inner_text()
        ), "Missing Source Code link in site footer"

        # Rider alias search: Penn Station -> NY Moynihan Train Hall
        alias_box = page.locator("#lookup-origin")
        alias_box.click()
        alias_box.fill("Penn Station")
        page.wait_for_selector(
            "#lookup-origin-list button[role='option']", timeout=10000
        )
        assert (
            page.locator(
                "#lookup-origin-list button[role='option']",
                has_text="NY Moynihan Train Hall",
            ).count()
            >= 1
        ), "Expected 'Penn Station' alias to surface NY Moynihan Train Hall"

        # Trip tab: Redwood City -> Mountain View
        orig_box = page.locator("#lookup-origin")
        orig_box.click()
        orig_box.fill("Redwood City")
        page.locator(
            "#lookup-origin-list button[role='option']",
            has_text="Redwood City",
        ).first.click()

        dest_box = page.locator("#lookup-dest")
        dest_box.click()
        dest_box.fill("Mountain View")
        page.locator(
            "#lookup-dest-list button[role='option']",
            has_text="Mountain View",
        ).first.click()

        station_map, _, _ = _load_compiled_resolvers()
        rdw_slug = station_map["ussjc-rdw"]
        mtv_slug = station_map["ussjc-mtv"]
        mlbr_slug = station_map["ussfo-mlbr"]
        kyo_slug = station_map["jpkyo-kyo"]
        tyo_slug = station_map["jptyo-tyo"]

        page.locator("form button[type='submit']").first.click()
        page.wait_for_function(
            f"window.location.pathname.startsWith('/trip/{rdw_slug}/{mtv_slug}')",
            timeout=15000,
        )
        page.wait_for_selector("h1", timeout=10000)
        trip_meta_text = page.locator(".trip-header-meta").inner_text()
        assert "USSJC-RDW" not in trip_meta_text, (
            "Raw internal station code leaked into trip header: "
            f"{trip_meta_text!r}"
        )
        page.locator(".trip-periods-details > summary").click()
        rdw_body = page.inner_text("body")
        for expected_tok in [
            "AM Peak",
            "Midday",
            "PM Peak",
            "Evening",
            "Saturday",
            "Use This Evidence — Cite, Share & Act",
            "ride",
        ]:
            assert expected_tok in rdw_body, (
                f"Expected {expected_tok!r} on Redwood City -> Mountain View"
            )
        assert page.locator(".trip-reverse-btn").count() == 0, (
            "Redundant Reverse trip button should be removed"
        )
        assert "Reverse trip" not in rdw_body, (
            "Unexpected 'Reverse trip' text on trip page"
        )

        # Toggle WE explanation & Saturday schedule bar on trip page
        explain_sec = page.locator(".trip-explain-block")
        explain_sec.get_by_role("button", name="WE", exact=True).click()
        page.wait_for_function(
            "document.querySelector('.trip-explain-title')"
            "?.textContent?.includes('Why Weekend')",
            timeout=10000,
        )
        sat_btn = page.locator(".trip-sched-section").get_by_role(
            "button", name="Saturday", exact=True
        )
        sat_btn.click()
        assert sat_btn.get_attribute("aria-pressed") == "true", (
            "Expected Saturday button to set aria-pressed=true"
        )

        # Station tab on Home -> canonical /station/<mlbr_uuid>
        page.goto(f"{base_url}/", wait_until="networkidle")
        page.get_by_role("tab", name="Station", exact=True).click()
        assert page.locator("#lookup-dest").count() == 0, (
            "Station tab should hide destination combobox"
        )
        st_box = page.locator("#lookup-origin")
        st_box.click()
        st_box.fill("Millbrae")
        assert page.locator("#lookup-origin-list .tl-code").count() == 0, (
            "Station combobox must not show raw internal codes (#16)"
        )
        page.locator(
            "#lookup-origin-list button[role='option']",
            has_text="Millbrae",
        ).first.click()
        page.locator("form button[type='submit']").first.click()
        page.wait_for_function(
            f"window.location.pathname.startsWith('/station/{mlbr_slug}')",
            timeout=15000,
        )

        # Station page: no raw internal code pill (#16), location link, spines
        page.wait_for_selector("h1", timeout=10000)
        title_row_text = page.locator(".station-title-row").inner_text()
        assert "USSFO-MLBR" not in title_row_text, (
            "Raw internal code must not appear in station header: "
            f"{title_row_text!r}"
        )
        assert (
            page.locator(".station-title-row .station-code-pill").count() == 0
        ), "Expected station-code-pill removed from station header (#16)"
        sb_legend = page.locator(".sb-legend-row").inner_text()
        assert "~2\u00d7 avg wait" in sb_legend, sb_legend
        assert "\u00bd" not in sb_legend, sb_legend
        assert page.locator('a[href="/location/usmlb"]').count() >= 1, (
            "Missing /location/usmlb link on Millbrae station page"
        )
        expanded_btns = page.locator('button[aria-expanded="true"]')
        assert expanded_btns.count() == 0, (
            "Expected all service lines collapsed by default on station page"
        )
        caltrain_btn = page.locator(
            "button.sb-line-head-btn", has_text="Caltrain"
        ).first
        caltrain_btn.click()
        page.wait_for_function(
            "document.body.innerText.includes('THIS STATION')",
            timeout=10000,
        )
        branch_labels = " | ".join(
            page.locator(".sb-branch-label").all_inner_texts()
        )
        assert "← Toward " in branch_labels and "→ Toward " in branch_labels, (
            f"Expected directional Toward labels, got {branch_labels!r}"
        )
        assert "From " not in branch_labels, (
            f"Unexpected 'From ' branch direction label: {branch_labels!r}"
        )

        # Location page: /location/usoak
        page.goto(f"{base_url}/location/usoak", wait_until="networkidle")
        oakland_links = page.locator('.station-dir-grid a[href^="/station/"]')
        assert oakland_links.count() >= 9, (
            f"Expected >= 9 Oakland station links, got {oakland_links.count()}"
        )
        assert (
            page.locator(".station-dir-card .station-code-pill").count() == 0
        ), "Location station cards must not show raw internal code pills (#16)"

        # Explore page: top 10 busiest default, no Show All, US National + Japan
        page.goto(f"{base_url}/explore", wait_until="networkidle")
        default_cards = page.locator("a.explore-station-card").count()
        assert 1 <= default_cards <= 10, (
            f"Expected 1..10 default Explore cards, got {default_cards}"
        )
        show_all_btns = page.get_by_role(
            "button", name=re.compile(r"Show all", re.I)
        )
        assert show_all_btns.count() == 0, (
            "Explore should not have a 'Show all' button"
        )
        assert page.locator("a.explore-city-chip").count() >= 1, (
            "Expected Browse by city chips on /explore"
        )
        load_more_btn = page.get_by_role(
            "button", name=re.compile(r"Load \+24 more", re.I)
        )
        assert load_more_btn.count() >= 1, (
            "Expected 'Load +24 more' pagination button on /explore"
        )
        load_more_btn.first.click()
        page.wait_for_function(
            "document.querySelectorAll('a.explore-station-card').length > 10",
            timeout=10000,
        )
        region_group = page.locator('[aria-label="Filter by region"]')
        us_nat_btn = region_group.get_by_role(
            "button", name="US National", exact=True
        )
        assert us_nat_btn.count() == 1
        region_group.get_by_role("button", name="Japan", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Kyoto Station')",
            timeout=10000,
        )
        search_box = page.get_by_label("Search station name, city, or agency")
        search_box.fill("JPKYO-KYO")
        page.wait_for_function(
            "document.querySelectorAll('a.explore-station-card').length === 1",
            timeout=10000,
        )
        search_box.fill("")
        region_group.get_by_role("button", name="Toronto", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Union Station')",
            timeout=10000,
        )

        # Trip page: linked stations, wait-colored ticks, compact container bar
        page.goto(
            f"{base_url}/trip/{kyo_slug}/{tyo_slug}", wait_until="networkidle"
        )
        assert page.locator(f'a[href="/station/{kyo_slug}"]').count() >= 1, (
            f"Missing link from origin station name to /station/{kyo_slug}"
        )
        assert page.locator(f'a[href="/station/{tyo_slug}"]').count() >= 1, (
            f"Missing link from destination station name to /station/{tyo_slug}"
        )
        compact_bar = page.locator(
            ".container-narrow .trip-lookup-bar .lookup-form--compact"
        )
        assert compact_bar.count() == 1, (
            "Compact From/To lookup should sit inside .container-narrow"
        )
        assert page.locator(".chart-grade-legend").count() == 1, (
            "Missing frequency chart wait-grade color legend"
        )
        tick_strokes = page.evaluate(
            """() => Array.from(
                document.querySelectorAll('.trip-sched-section svg line')
            ).map((el) => el.getAttribute('stroke')).filter(Boolean)"""
        )
        assert len(set(tick_strokes)) >= 2, (
            f"Expected wait-color-coded chart ticks, got {tick_strokes[:10]}"
        )
        page.goto(
            f"{base_url}/trip/usnyc-tsq/usnyc-usq", wait_until="networkidle"
        )
        page.locator(".trip-periods-details > summary").click()
        nyc_body = page.inner_text("body")
        for expected_tok in [
            "AM Peak",
            "Midday",
            "PM Peak",
            "ride",
            "Representative journey & transfers",
        ]:
            assert expected_tok in nyc_body, (
                f"Expected {expected_tok!r} on Times Sq -> Union Sq"
            )
        assert page.locator(".trip-journey-calc").count() == 1, (
            "Missing .trip-journey-calc note on Times Sq -> Union Sq"
        )
        assert page.locator(".trip-journey-transfer-stops").count() >= 1, (
            "Missing transfer station note on Times Sq -> Union Sq"
        )
        xfer_stop_text = (
            page.locator(".trip-journey-transfer-stops")
            .first.inner_text()
            .strip()
        )
        assert len(xfer_stop_text) > 0, (
            "Empty transfer station name on Times Sq -> Union Sq"
        )
        nyc_main_box = page.locator(".trip-header-main").bounding_box()
        nyc_badge_box = page.locator(".trip-header-badge").bounding_box()
        assert nyc_main_box is not None and nyc_badge_box is not None, (
            "Expected trip header bounding boxes on Times Sq -> Union Sq"
        )
        assert (
            nyc_badge_box["x"] >= nyc_main_box["x"] + nyc_main_box["width"] - 2
        ), f"Grade badge dropped on NYC trip: {nyc_badge_box} vs {nyc_main_box}"
        assert (
            nyc_badge_box["y"] < nyc_main_box["y"] + nyc_main_box["height"]
        ), (
            f"Grade badge pushed down on NYC trip: "
            f"{nyc_badge_box} vs {nyc_main_box}"
        )
        assert page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on Times Sq -> Union Sq"
        )

        # Multi-hop cross-country trip: Sunnyvale -> Joliet
        page.goto(
            f"{base_url}/trip/ussjc-snv/uschi-jol", wait_until="networkidle"
        )
        page.locator(".trip-periods-details > summary").click()
        multihop_body = page.inner_text("body")
        for expected_tok in [
            "Representative journey & transfers",
            "Multi-day",
            "07:00\u201309:00",
            "Why Weekday",
        ]:
            assert expected_tok in multihop_body, (
                f"Expected {expected_tok!r} on Sunnyvale -> Joliet"
            )
        leg_count = page.locator(".trip-journey-leg").count()
        assert leg_count >= 4, (
            "Expected >= 4 journey legs on Sunnyvale -> Joliet, "
            f"got {leg_count}"
        )
        assert page.locator(".trip-journey-leg-grade").count() >= 4, (
            "Missing per-leg WaitGrade badges on Sunnyvale -> Joliet"
        )
        assert page.locator(".trip-journey-calc").count() == 1, (
            "Missing transfer calculation note on Sunnyvale -> Joliet"
        )
        assert page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on Sunnyvale -> Joliet"
        )

        # Same-feed 1-transfer corridor: Embarcadero -> Berryessa
        page.goto(
            f"{base_url}/trip/ussfo-embr/ussjc-bery", wait_until="networkidle"
        )
        bart_xfer_body = page.inner_text("body")
        for expected_tok in [
            "Representative journey & transfers",
            "Why Weekday",
        ]:
            assert expected_tok in bart_xfer_body, (
                f"Expected {expected_tok!r} on Embarcadero -> Berryessa"
            )
        assert page.locator(".trip-journey-leg-grade").count() >= 2, (
            "Missing per-leg WaitGrade badges on Embarcadero -> Berryessa"
        )
        assert page.locator(".trip-journey-calc").count() == 1, (
            "Missing transfer calculation note on Embarcadero -> Berryessa"
        )
        assert page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on Embarcadero -> Berryessa"
        )

        # Design page: lockup=none and non-generator sections removed
        page.goto(f"{base_url}/design", wait_until="networkidle")
        assert page.locator('select option[value="none"]').count() == 0, (
            "Lockup 'none' option must be removed from /design"
        )
        design_body = page.inner_text("body")
        for forbidden_sec in [
            "Brand SVG Marks",
            "Route-Name Collision Proof",
            "Public JSON & SVG Endpoints",
        ]:
            assert forbidden_sec not in design_body, (
                f"Removed section {forbidden_sec!r} rendered on /design"
            )

        # 3. Report cards, changelog, interactive, axe, keyboard, mobile, HCM
        verify_agencies_directory(page, base_url)
        verify_agency_line_report_cards(page, base_url)
        verify_changes_page(page, base_url, browser)
        verify_wave3_features(page, base_url)
        verify_semantic_dom(page, base_url)
        verify_axe_sweeps(page, base_url)
        verify_keyboard_flows(page, base_url)
        verify_wave2_interactive_regressions(page, base_url, browser)
        verify_mobile_and_forced_colors(browser, base_url, errors)
        verify_wave7_civic_and_simulator(page, base_url, browser, errors)
        verify_wave9_near_and_seo(page, base_url, browser, errors)
        verify_wave10_lifestyle_watchlist_share(page, base_url, browser, errors)

        ctx.close()
        browser.close()

        assert not errors, "Browser errors detected:\n" + "\n".join(errors)
        print(
            "[browser-desktop] Passed Home tabs, Near Me, Station UN/LOCODE, "
            "Location scorecard, Agency report cards, Line strip maps, "
            "Explore busiest-10 & Japan, Trip wait chart, Design lockup, "
            "WCAG axe-core AA, keyboard, mobile 320-667px, & forced-colors."
        )


def verify_agency_line_report_cards(page: sync_api.Page, base_url: str) -> None:
    """Verifies LocationScorecard, /agency/<feedId>, and /line/<feedId>/<line>.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
    """
    # 1. Location scorecard on /location/usoak (with /near link)
    page.goto(f"{base_url}/location/usoak", wait_until="networkidle")
    scorecard = page.locator(".loc-scorecard")
    sync_api.expect(scorecard).to_be_visible()
    sc_text = scorecard.inner_text()
    assert "Check an address" in sc_text, (
        f"Expected /near CTA in LocationScorecard: {sc_text!r}"
    )
    near_link = scorecard.locator('a[href^="/near"]')
    assert near_link.count() == 1, "Expected 1 /near link on location page"
    near_href = near_link.get_attribute("href") or ""
    assert "region=bay-area" in near_href and "city=Oakland" in near_href, (
        f"Unexpected /near href on /location/usoak: {near_href!r}"
    )
    assert "(highest-graded corridor per station)" in sc_text, (
        f"Missing highest-graded corridor disclosure in scorecard: {sc_text!r}"
    )
    assert "no service)" in sc_text, (
        f"Missing plain-English no service share label: {sc_text!r}"
    )
    assert scorecard.locator(".loc-scale-key").is_visible(), (
        "Missing grade scale key in LocationScorecard"
    )
    assert scorecard.locator(".loc-drop-pill").count() >= 1, (
        "Expected weekend drop pills in Oakland LocationScorecard"
    )
    wknd_btn = scorecard.get_by_role("button", name="Weekend", exact=True)
    wknd_btn.click()
    assert wknd_btn.get_attribute("aria-pressed") == "true", (
        "Expected Weekend button to set aria-pressed=true"
    )
    assert scorecard.locator(".agency-grade-bar").is_visible(), (
        "Missing grade distribution bar in LocationScorecard"
    )
    assert scorecard.locator("a.loc-spotlight-row").count() >= 2, (
        "Expected spotlight station links on /location/usoak"
    )
    more_btn_text = page.locator(".dir-more-btn").inner_text()
    assert "+24 more" not in more_btn_text and "remaining" in more_btn_text, (
        f"Expected exact remaining count on Oakland btn: {more_btn_text!r}"
    )

    page.goto(f"{base_url}/location/usedm", wait_until="networkidle")
    assert page.locator(".loc-scorecard .loc-drop-pill.is-mild").count() >= 1, (
        "Expected neutral .is-mild pill for 1-tier A->C weekend drops"
    )

    # 2. /agencies -> Report card link -> canonical /agency/<caltrain_uuid>
    _, agency_map, line_map = _load_compiled_resolvers()
    caltrain_uuid = agency_map["caltrain"]
    mainline_uuid = line_map["caltrain/mainline"]
    page.goto(f"{base_url}/agencies", wait_until="networkidle")
    caltrain_report_link = page.locator("#caltrain a.agency-report-link")
    sync_api.expect(caltrain_report_link).to_be_visible()
    caltrain_report_link.click()
    page.wait_for_function(
        f"window.location.pathname === '/agency/{caltrain_uuid}'",
        timeout=15000,
    )
    page.wait_for_selector(".agency-dist-card", timeout=10000)

    hero_text = page.locator(".agency-report-hero").inner_text()
    assert "Agency Report Card" in hero_text, hero_text
    assert "Spec" not in hero_text, (
        f"Spec attribution must stay in footnote, not hero: {hero_text!r}"
    )
    assert page.locator(".agency-kpi-card").count() == 3, (
        "Expected 3 KPI cards on /agency/caltrain"
    )
    assert page.locator(".agency-kpi-badge-pair").count() == 2, (
        "Expected both Hubs and Floor grade pairs in KPI 2"
    )
    kpi_text = " ".join(page.locator(".agency-kpi-card").all_inner_texts())
    assert "Spec" not in kpi_text, (
        f"Spec attribution must stay in footnote, not KPIs: {kpi_text!r}"
    )
    assert "Distance tiers based on half route length" in kpi_text
    assert "avg wait" in kpi_text, kpi_text
    assert page.locator(".agency-dist-card .agency-grade-bar").is_visible()
    assert page.locator(".agency-dist-card .loc-scale-key").is_visible()
    dist_note = page.locator(".agency-dist-note").inner_text()
    assert (
        "evaluated" in dist_note
        and "no service" in dist_note
        and "stations with no weekday service" in dist_note
        and "halts" not in dist_note
    ), dist_note
    footnote = page.locator(".agency-report-footnote").inner_text()
    assert "WaitGrade line methodology (Spec §2):" in footnote, (
        f"Missing methodology footnote opening: {footnote!r}"
    )

    # Verify ShareEmbedDrawer Zone 1/3 only (no Zone 2 badge embed)
    assert page.locator("#share-cite-drawer[open]").count() == 1, (
        "Expected Zone 1/3 ShareEmbedDrawer open on /agency/caltrain"
    )
    assert page.locator(".share-embed-subdrawer").count() == 0, (
        "Zone 2 badge embed must be omitted on /agency/caltrain"
    )
    ag_testimony = page.locator(
        '[data-snippet="testimony"] .share-snippet-code'
    ).inner_text()
    assert "1 evaluated line " in ag_testimony, ag_testimony
    assert "(—)" not in ag_testimony, ag_testimony
    assert "≥ 2-grade" in ag_testimony, ag_testimony

    # Verify filter/sort controls & CSV export
    sort_select = page.locator("#agency-line-sort")
    assert sort_select.input_value() == "worst-floor"
    sort_select.select_option("line-order")
    assert sort_select.input_value() == "line-order"
    with page.expect_download() as ag_dl:
        page.get_by_role("button", name="Export Agency CSV", exact=True).click()
    ag_csv_path = ag_dl.value.path()
    assert ag_csv_path is not None
    ag_csv = pathlib.Path(ag_csv_path).read_bytes()
    assert ag_csv.startswith(b"\xef\xbb\xbf"), (
        "Expected UTF-8 BOM in agency CSV"
    )
    assert "Line_Slug" in ag_csv.decode("utf-8-sig")

    # 3. Navigate from /agency/<caltrain_uuid> -> /line/<mainline_uuid>
    mainline_link = page.locator(
        f'.agency-lines-table a[href="/line/{mainline_uuid}"]'
    ).first
    sync_api.expect(mainline_link).to_be_visible()
    mainline_link.click()
    page.wait_for_function(
        f"window.location.pathname === '/line/{mainline_uuid}'",
        timeout=15000,
    )
    page.wait_for_selector(".line-spine-card", timeout=10000)

    assert page.locator(".line-zone-card").count() == 3, (
        "Expected 3 summary zone cards on /line/caltrain/mainline"
    )
    zones_text = " ".join(page.locator(".line-zone-card").all_inner_texts())
    assert "avg wait" in zones_text, zones_text
    assert "No weekend service (—)" in zones_text, zones_text
    assert "<5% daily trips" in zones_text and "no WD service" in zones_text, (
        zones_text
    )
    all_stops_btn = page.get_by_role(
        "button", name=re.compile(r"^All stops \(")
    )
    key_hubs_btn = page.get_by_role(
        "button", name=re.compile(r"^Key hubs & exceptions \(")
    )
    assert all_stops_btn.get_attribute("aria-pressed") == "true", (
        "Expected All stops view active by default on /line/caltrain/mainline"
    )
    assert "Key hubs & exceptions" in page.inner_text(".line-controls-bar")
    strip_legend = page.locator(".line-strip-legend").inner_text()
    assert "Skipped local stops" in strip_legend, strip_legend
    assert "<5% trips (excl. from floor)" in strip_legend, strip_legend
    assert page.locator(".line-strip-svg").is_visible(), (
        "Expected desktop horizontal SVG strip map on /line/caltrain/mainline"
    )
    svg_texts = page.locator(".line-strip-svg text").all_text_contents()
    assert not any("…" in t or "**" in t for t in svg_texts), (
        f"Desktop SVG strip labels must not truncate or double *: {svg_texts!r}"
    )
    assert page.locator(".line-skip-row").count() == 0, (
        "Default All stops view should show every stop with zero skip dividers"
    )
    spine_text = page.locator(".line-spine-card").inner_text()
    assert "Palo Alto" in spine_text and "Mountain View" in spine_text, (
        f"Expected Palo Alto & Mountain View visible by default: {spine_text!r}"
    )
    assert "Weekends only (No WD)" in spine_text, spine_text
    assert "No weekday service · excl. from WD floor" in spine_text, spine_text
    assert "halts" not in spine_text, spine_text
    line_footnote = page.locator(".agency-report-footnote").inner_text()
    assert "WaitGrade line methodology (Spec §2):" in line_footnote, (
        line_footnote
    )
    assert page.locator(".line-spine-card .line-rail").count() >= 25, (
        "Expected full Caltrain vertical .line-rail spine rows by default"
    )

    # Toggle Key hubs & exceptions; check major hub kept and <= 10 stops
    key_hubs_btn.click()
    assert key_hubs_btn.get_attribute("aria-pressed") == "true"
    assert page.locator(".line-skip-row").count() >= 1, (
        "Expected skip dividers in condensed Key hubs & exceptions view"
    )
    key_rail_count = page.locator(".line-spine-card .line-table-row").count()
    assert 1 <= key_rail_count <= 10, (
        f"Expected <= 10 stops in key view, got {key_rail_count}"
    )
    key_spine_text = page.locator(".line-spine-card").inner_text()
    assert "Major Hub (75th pct)" in key_spine_text, (
        f"Major hub must not be starved in key view: {key_spine_text!r}"
    )

    # Toggle WD | Sat | Sun and switch back to All stops
    sat_sun_btn = page.get_by_role("button", name="WD | Sat | Sun", exact=True)
    sat_sun_btn.click()
    assert sat_sun_btn.get_attribute("aria-pressed") == "true"
    assert page.locator(".line-triad-stamp").count() >= 1
    page.get_by_role("button", name="WD | WE", exact=True).click()

    all_stops_btn.click()
    assert page.locator(".line-skip-row").count() == 0, (
        "All stops view should show every stop with zero skip dividers"
    )

    with page.expect_download() as line_dl:
        page.get_by_role("button", name="Export Line CSV", exact=True).click()
    line_csv_path = line_dl.value.path()
    assert line_csv_path is not None
    line_csv = pathlib.Path(line_csv_path).read_bytes()
    assert line_csv.startswith(b"\xef\xbb\xbf"), (
        "Expected UTF-8 BOM in line CSV"
    )
    assert "Stop_Slug" in line_csv.decode("utf-8-sig")

    assert page.locator("#share-cite-drawer[open]").count() == 0, (
        "Expected ShareEmbedDrawer collapsed by default on /line/*"
    )
    page.locator('button[data-open-share="true"]').click()
    page.wait_for_selector("#share-cite-drawer[open]", timeout=10000)
    assert page.locator(".share-embed-subdrawer").count() == 0, (
        "Zone 2 badge embed must be omitted on /line/*"
    )


def verify_wave9_near_and_seo(
    page: sync_api.Page,
    base_url: str,
    browser: sync_api.Browser,
    errors: list[str],
) -> None:
    """Verifies Wave 9 lazy shards, Near Me tab, /near explorer, and SEO.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
        browser: Playwright browser for isolated request/geo/offline contexts.
        errors: Shared browser error list for console and page errors.
    """
    # 1. Verify / does NOT fetch regions/*.search.json or geo/* upfront
    lazy_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    lazy_page = lazy_ctx.new_page()
    _attach_page_error_listeners(lazy_page, errors)
    seen_urls: list[str] = []
    lazy_page.on("request", lambda req: seen_urls.append(req.url))

    lazy_page.goto(f"{base_url}/", wait_until="networkidle")
    assert any("/data/v1/client-index.json" in u for u in seen_urls), (
        f"Expected /data/v1/client-index.json on / load: {seen_urls}"
    )
    assert not any("/data/v1/regions/" in u for u in seen_urls), (
        f"Unexpected eager region shard fetch on / load: {seen_urls}"
    )
    assert not any("/data/v1/geo/" in u for u in seen_urls), (
        f"Unexpected eager geo fetch on / load: {seen_urls}"
    )

    # Typing >= 2 chars for non-featured station lazy-loads regional shards
    orig_input = lazy_page.locator("#lookup-origin")
    orig_input.click()
    orig_input.fill("Broadway")
    lazy_page.wait_for_selector(
        "#lookup-origin-list button[role='option']", timeout=10000
    )
    assert any(
        "/data/v1/regions/bay-area.search.json" in u for u in seen_urls
    ), "Expected lazy regional search shard fetch on non-featured query"
    assert (
        lazy_page.locator(
            "#lookup-origin-list button[role='option']", has_text="Broadway"
        ).count()
        >= 1
    ), "Expected non-featured 'Broadway' from lazy bay-area shard"
    lazy_ctx.close()

    # 2. Near Me tab, roving tablist, lazy geo/index, GPS denial, submit
    geo_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    geo_ctx.add_init_script(
        """() => {
            Object.defineProperty(navigator, 'geolocation', {
                configurable: true,
                value: {
                    getCurrentPosition: (_ok, err) => {
                        if (err) {
                            err({
                                code: 1,
                                PERMISSION_DENIED: 1,
                                message: 'User denied Geolocation',
                            });
                        }
                    },
                },
            });
        }"""
    )
    geo_page = geo_ctx.new_page()
    _attach_page_error_listeners(geo_page, errors)
    geo_urls: list[str] = []
    geo_page.on("request", lambda req: geo_urls.append(req.url))

    geo_page.goto(f"{base_url}/", wait_until="networkidle")
    assert not any("/data/v1/geo/" in u for u in geo_urls), (
        "Geo files must not load before Near Me tab focus/activation"
    )
    trip_tab = geo_page.get_by_role("tab", name="Trip", exact=True)
    trip_tab.focus()
    geo_page.keyboard.press("ArrowRight")
    geo_page.keyboard.press("ArrowRight")
    near_tab = geo_page.get_by_role("tab", name="Near Me", exact=True)
    assert near_tab.get_attribute("aria-selected") == "true", (
        "ArrowRight twice from Trip tab should activate Near Me tab"
    )
    geo_page.wait_for_selector("#lookup-near", timeout=10000)
    geo_page.wait_for_function("() => true", timeout=2000)
    home_near_text = geo_page.inner_text(".lookup-form")
    assert "straight-line distance" in home_near_text, home_near_text
    for ex_label in [
        "SF Mission (94110)",
        "Chicago Logan Sq (60647)",
        "NYC Midtown (10001)",
    ]:
        assert ex_label in home_near_text, f"Missing {ex_label!r} on Near Me"
    assert any("/data/v1/geo/index.json" in u for u in geo_urls), (
        f"Expected lazy geo/index.json load on Near Me activation: {geo_urls}"
    )

    geo_page.locator(".lookup-gps-btn").click()
    status_el = geo_page.locator('.lookup-gps-status[role="status"]')
    sync_api.expect(status_el).to_be_visible()
    assert "blocked" in status_el.inner_text().lower(), status_el.inner_text()
    focused_id = geo_page.evaluate("document.activeElement?.id || ''")
    assert focused_id == "lookup-near", (
        f"GPS denial should return focus to #lookup-near, got {focused_id!r}"
    )

    near_box = geo_page.locator("#lookup-near")
    near_box.fill("Oakland")
    geo_page.wait_for_selector(
        "#lookup-near-list button[role='option']", timeout=10000
    )
    oak_first = geo_page.locator("#lookup-near-opt-0").inner_text()
    assert "Oakland, CA" in oak_first, (
        f"Expected Oakland, CA ranked #1 for 'Oakland', got {oak_first!r}"
    )
    assert "oakland-ca" not in oak_first.lower(), (
        f"Raw place slug exposed in Near Me dropdown: {oak_first!r}"
    )
    assert "Oaklands, BC" not in geo_page.inner_text("#lookup-near-list"), (
        "Unexpected Oaklands, BC in Near Me autocomplete"
    )

    near_box.fill("94110")
    geo_page.wait_for_selector(
        "#lookup-near-list button[role='option']", timeout=10000
    )
    geo_page.locator(
        "#lookup-near-list button[role='option']", has_text="94110"
    ).first.click()
    geo_page.get_by_role(
        "button", name="Find Nearby Stations", exact=True
    ).click()
    geo_page.wait_for_url("**/near**", timeout=15000)
    geo_page.wait_for_selector(".near-stop-card", timeout=10000)
    near_text = geo_page.inner_text("main")
    assert "straight-line" in near_text, near_text
    assert "Pin area" in near_text, "Expected Pin area button on /near results"
    assert "Distances are straight-line" in near_text, near_text
    assert "?walk=" not in geo_page.content(), "Unexpected ?walk= param"

    # Radius switch 0.5 mi -> 1 mi -> 2 mi
    geo_page.get_by_role("button", name="1 mi", exact=True).click()
    geo_page.wait_for_function(
        "window.location.search.includes('radius_m=1600')", timeout=10000
    )
    geo_page.wait_for_selector(".near-stop-card", timeout=10000)

    # Plan trip from here -> context chip -> ArrowDown selects #1 -> trip
    geo_page.locator("button.near-plan-btn").first.click()
    sync_api.expect(geo_page.locator(".near-origin-chip")).to_be_visible()
    sync_api.expect(geo_page.locator(".near-origin-hint")).to_be_visible()
    sync_api.expect(geo_page.locator(".near-top-caveat")).to_be_visible()
    dest_box = geo_page.locator("#near-dest")
    dest_box.fill("Embarcadero")
    geo_page.wait_for_selector(
        "#near-dest-list button[role='option']", timeout=10000
    )
    first_dest_text = geo_page.locator(
        "#near-dest-list button[role='option']"
    ).first.inner_text()
    assert "SF Embarcadero" in first_dest_text, (
        f"Expected SF Embarcadero ranked #1, got {first_dest_text!r}"
    )
    geo_page.keyboard.press("ArrowDown")
    first_dest_opt = geo_page.locator("#near-dest-opt-0")
    assert first_dest_opt.get_attribute("aria-selected") == "true", (
        "ArrowDown should highlight first option (index 0), not skip to 1"
    )
    geo_page.keyboard.press("Enter")
    sync_api.expect(geo_page.locator("a.near-go-trip-btn")).to_be_visible()
    plan_links = geo_page.locator('a.near-plan-link[href^="/trip/"]')
    assert plan_links.count() >= 1, (
        "Expected canonical /trip/ Plan trip links after picking destination"
    )
    first_trip_href = plan_links.first.get_attribute("href") or ""
    assert "?walk=" not in first_trip_href, (
        f"Unexpected ?walk= param in trip link: {first_trip_href!r}"
    )
    assert "?from=" not in first_trip_href, (
        f"Unexpected ?from= param in trip link: {first_trip_href!r}"
    )
    plan_links.first.click()
    geo_page.wait_for_url("**/trip/**", timeout=15000)
    geo_ctx.close()

    # 3. GPS Walking route link + degraded states (empty, street, landmark)
    page.goto(
        f"{base_url}/near?lat=37.752&lon=-122.415&gps=1",
        wait_until="networkidle",
    )
    page.wait_for_selector(".near-stop-card", timeout=10000)
    assert page.locator(".near-walk-link").count() >= 1, (
        "Expected Walking route link when gps=1"
    )

    page.goto(
        f"{base_url}/near?q=123%20Valencia%20St", wait_until="networkidle"
    )
    street_text = page.inner_text("main")
    assert "Full street-address geocoding isn't built in yet." in street_text, (
        street_text
    )
    assert page.locator(".near-radius-group").count() == 0, (
        "Radius switch should be hidden on unresolved street-address state"
    )

    page.goto(f"{base_url}/near?q=Ferry%20Building", wait_until="networkidle")
    landmark_text = page.inner_text("main")
    assert (
        "Couldn\u2019t match" in landmark_text
        or "Couldn't match" in landmark_text
    ), landmark_text

    page.goto(f"{base_url}/near?q=99999", wait_until="networkidle")
    uncovered_text = page.inner_text("main")
    assert "WaitGrade doesn't index transit in 99999 yet." in uncovered_text, (
        uncovered_text
    )
    assert page.locator(".near-radius-group").count() == 0, (
        "Radius switch should be hidden on uncovered state"
    )
    assert page.locator('main a[href="/explore"]').count() >= 1
    assert page.locator('main a[href="/agencies"]').count() >= 1

    # Mocked empty radius with outsideRadiusNearest + offline retry
    deg_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    deg_page = deg_ctx.new_page()
    _attach_page_error_listeners(deg_page, errors)

    def _empty_radius_near(route: sync_api.Route) -> None:
        payload = {
            "specVersion": "0.3",
            "generatedAt": "2026-12-15T00:00:00.000Z",
            "query": {"lat": 37.752, "lon": -122.415, "radiusM": 800},
            "covered": True,
            "distanceKind": "straight-line",
            "barrierCaveat": (
                "Distances are straight-line and may differ from walking."
            ),
            "stops": [],
            "outsideRadiusNearest": [
                {
                    "slug": "ussfo-embr",
                    "code": "USSFO-EMBR",
                    "name": "SF Embarcadero",
                    "city": "San Francisco",
                    "location": "San Francisco, CA",
                    "region": "bay-area",
                    "lat": 37.793,
                    "lon": -122.397,
                    "modes": ["METRO"],
                    "services": ["BART"],
                    "feeds": ["bart"],
                    "wdGrade": "A",
                    "weGrade": "B",
                    "wdHEff": 5.0,
                    "weHEff": 12.0,
                    "weekdayTrips": 920,
                    "distanceM": 2150,
                }
            ],
        }
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps(payload),
        )

    deg_page.route("**/api/v1/near*", _empty_radius_near)
    deg_page.goto(
        f"{base_url}/near?lat=37.752&lon=-122.415&label=94110",
        wait_until="networkidle",
    )
    deg_page.wait_for_selector(".near-expand-btn", timeout=10000)
    deg_text = deg_page.inner_text("main")
    assert "Expand to 1 mi" in deg_text and "Expand to 2 mi" in deg_text, (
        deg_text
    )
    assert "SF Embarcadero" in deg_text, deg_text
    deg_ctx.close()

    off_near_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    off_near_page = off_near_ctx.new_page()
    off_near_page.on("pageerror", _make_page_error_handler(errors))
    off_near_page.route("**/api/v1/near*", lambda r: r.abort())
    off_near_page.goto(
        f"{base_url}/near?lat=37.752&lon=-122.415&label=94110",
        wait_until="domcontentloaded",
    )
    off_near_page.wait_for_selector(
        '.index-load-error[role="alert"]', timeout=10000
    )
    off_near_page.unroute("**/api/v1/near*")
    off_near_page.locator(".index-retry-btn").click()
    off_near_page.wait_for_selector(".near-stop-card", timeout=10000)
    off_near_ctx.close()


def _install_cls_observer(context: sync_api.BrowserContext) -> None:
    """Installs a PerformanceObserver accumulating non-input layout shift.

    Args:
        context: Playwright browser context receiving the init script.
    """
    context.add_init_script(
        """(() => {
            window.__wgCls = 0;
            if (typeof PerformanceObserver === 'function') {
                try {
                    const po = new PerformanceObserver((list) => {
                        for (const entry of list.getEntries()) {
                            if (!entry.hadRecentInput) {
                                window.__wgCls += entry.value || 0;
                            }
                        }
                    });
                    po.observe({ type: 'layout-shift', buffered: true });
                } catch {
                    // Unsupported layout-shift entry type.
                }
            }
        })();"""
    )


def verify_wave10_lifestyle_watchlist_share(
    page: sync_api.Page,
    base_url: str,
    browser: sync_api.Browser,
    errors: list[str],
) -> None:
    """Verifies Lifestyle Readout, zero-CLS Watchlist, Quick Actions, and PDF.

    Args:
        page: Active desktop Playwright page.
        base_url: Base origin of the running WaitGrade server.
        browser: Browser for isolated CLS, mobile, and blocked-storage runs.
        errors: Shared browser error list for console and page errors.
    """
    # 1. Lifestyle Readout + Weekend Cliff pill + collapsed 6-window drawer
    page.goto(
        f"{base_url}/trip/ussfo-embr/usoak-12th", wait_until="networkidle"
    )
    lifestyle_cards = page.locator(".trip-lifestyle-card")
    assert lifestyle_cards.count() == 3, (
        f"Expected 3 lifestyle cards, got {lifestyle_cards.count()}"
    )
    life_text = page.locator(".trip-lifestyle-block").inner_text()
    for heading in (
        "9\u20135 Commute",
        "Midday & Errands",
        "Weekends & Late Night",
    ):
        assert heading in life_text, f"Missing lifestyle card {heading!r}"
    cliff_pill = page.locator(".trip-lifestyle-tag.is-cliff")
    sync_api.expect(cliff_pill).to_be_visible()
    assert "Weekend Cliff" in cliff_pill.inner_text()

    periods_details = page.locator(".trip-periods-details")
    assert periods_details.count() == 1, "Missing .trip-periods-details"
    assert periods_details.get_attribute("open") is None, (
        "Expected .trip-periods-details collapsed by default"
    )
    periods_summary = periods_details.locator("summary")
    assert "Show" in periods_summary.inner_text()
    periods_summary.click()
    assert periods_details.get_attribute("open") is not None, (
        "Expected .trip-periods-details to expand on click"
    )
    assert "Hide" in periods_summary.inner_text()
    assert "AM Peak" in periods_details.inner_text()

    # Non-cliff 1-letter drop corridor must not show Weekend Cliff pill
    page.goto(
        f"{base_url}/trip/ussfo-embr/ussfo-daly", wait_until="networkidle"
    )
    assert page.locator(".trip-lifestyle-tag.is-cliff").count() == 0, (
        "1-letter WD B -> WE C drop must not show Weekend Cliff pill"
    )

    # Letter 1-page PDF + single-call window.print() check
    for pdf_route in (
        "/trip/ussfo-embr/ussfo-daly",
        "/trip/ussfo-embr/usoak-12th",
    ):
        page.goto(f"{base_url}{pdf_route}", wait_until="networkidle")
        pdf_bytes = page.pdf(format="Letter")
        pdf_pages = _count_pdf_pages(pdf_bytes)
        assert pdf_pages == 1, (
            f"Expected 1-page Letter PDF on {pdf_route}, got {pdf_pages}"
        )
        page.emulate_media(media="print")
        try:
            assert page.locator(".trip-lifestyle-grid").is_visible()
            assert not page.locator(".trip-periods-details").is_visible()
            assert not page.locator(".trip-quick-actions").is_visible()
            cols = page.evaluate(
                "window.getComputedStyle("
                "document.querySelector('.trip-lifestyle-grid')"
                ").gridTemplateColumns.split(' ').length"
            )
            assert cols == 3, f"Expected 3 print lifestyle columns, got {cols}"
        finally:
            page.emulate_media(media="null")

    print_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    print_ctx.add_init_script(
        "(() => { window.__pCalls = 0; "
        "window.print = () => { window.__pCalls++; }; })();"
    )
    print_page = print_ctx.new_page()
    print_page.goto(
        f"{base_url}/trip/ussfo-embr/usoak-12th", wait_until="networkidle"
    )
    print_page.locator("button.trip-print-btn").click()
    assert print_page.evaluate("window.__pCalls") == 1, (
        "Expected single window.print() call on trip-print-btn click"
    )
    print_ctx.close()

    # 2. Tier-aware Save PNG (?service=kodama 200 vs ?service=bogus 404)
    station_map, _, _ = _load_compiled_resolvers()
    tyo_uuid = station_map["jptyo-tyo"]
    sos_uuid = station_map["jposa-sos"]
    page.goto(
        f"{base_url}/trip/{tyo_uuid}/{sos_uuid}", wait_until="networkidle"
    )
    save_png = page.locator(".trip-quick-actions a", has_text="Save PNG")
    assert (
        save_png.get_attribute("href") == f"/og/trip/{tyo_uuid}/{sos_uuid}.png"
    )
    page.get_by_role("button", name=re.compile(r"Kodama", re.I)).first.click()
    page.wait_for_function(
        "window.location.search.includes('service=kodama')", timeout=10000
    )
    assert (
        save_png.get_attribute("href")
        == f"/og/trip/{tyo_uuid}/{sos_uuid}.png?service=kodama"
    )

    # 3. Zero-CLS cold-start / (0 pins), Pin round-trip, Edit/Remove/Clear all
    wl_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    _install_cls_observer(wl_ctx)
    wl_page = wl_ctx.new_page()
    _attach_page_error_listeners(wl_page, errors)

    wl_page.goto(f"{base_url}/", wait_until="networkidle")
    wl_page.wait_for_timeout(150)
    cold_cls = wl_page.evaluate("window.__wgCls || 0")
    assert cold_cls <= 0.002, (
        f"Expected near-zero CLS on cold /, got {cold_cls}"
    )
    # Warm reload of / with 0 pins must have 0.000 CLS
    wl_page.goto(f"{base_url}/", wait_until="networkidle")
    wl_page.wait_for_timeout(150)
    warm_empty_cls = wl_page.evaluate("window.__wgCls || 0")
    assert warm_empty_cls == 0.0, (
        f"Expected 0.000 CLS on warm empty /, got {warm_empty_cls}"
    )
    assert (
        wl_page.evaluate(
            "document.documentElement.getAttribute('data-has-pins')"
        )
        is None
    ), "Unexpected data-has-pins on empty /"
    assert not wl_page.locator(".watchlist-slot").is_visible()

    # Pin trip (ussfo-embr/usoak-12th)
    wl_page.goto(
        f"{base_url}/trip/ussfo-embr/usoak-12th", wait_until="networkidle"
    )
    pin_trip_btn = wl_page.locator(".trip-quick-actions .pin-btn")
    pin_trip_btn.click()
    sync_api.expect(pin_trip_btn).to_have_attribute("aria-pressed", "true")
    assert "Pinned" in pin_trip_btn.inner_text()

    # Reload / with 1 pin -> 0.000 CLS & attribute before paint
    wl_page.goto(f"{base_url}/", wait_until="networkidle")
    wl_page.wait_for_selector(".watchlist-item-link", timeout=10000)
    wl_page.wait_for_timeout(150)
    one_pin_cls = wl_page.evaluate("window.__wgCls || 0")
    assert one_pin_cls == 0.0, (
        f"Expected 0.000 CLS on 1-pin /, got {one_pin_cls}"
    )

    # Pin station (/station/ussfo-mlbr) and /near (94110)
    wl_page.goto(f"{base_url}/station/ussfo-mlbr", wait_until="networkidle")
    pin_st_btn = wl_page.locator(".trip-quick-actions .pin-btn")
    pin_st_btn.click()
    sync_api.expect(pin_st_btn).to_have_attribute("aria-pressed", "true")

    wl_page.goto(
        f"{base_url}/near?lat=37.752&lon=-122.415&label=94110%20(Mission)"
        "&region=bay-area&q=94110",
        wait_until="networkidle",
    )
    wl_page.wait_for_selector(".near-summary-actions .pin-btn", timeout=10000)
    pin_area_btn = wl_page.locator(".near-summary-actions .pin-btn")
    pin_area_btn.click()
    sync_api.expect(pin_area_btn).to_have_attribute("aria-pressed", "true")

    raw_store = wl_page.evaluate(
        "window.localStorage.getItem('wg_watchlist_v1') || ''"
    )
    assert "walk" not in raw_store.lower(), (
        f"Unexpected walk field persisted in watchlist: {raw_store!r}"
    )
    parsed_store = json.loads(raw_store)
    assert len(parsed_store) == 3, f"Expected 3 saved places: {parsed_store}"
    near_saved = next(x for x in parsed_store if x["kind"] == "near")
    assert near_saved.get("condenseDaily") is False
    assert "Near Me \u00b7 Best of" in near_saved["subtitle"]

    # Intercept /api/v1/changes for change pill (page.route disables HTTP font
    # cache in Playwright, so keep routed CLS within cold budget <= 0.002)
    wl_page.route(
        "**/api/v1/changes",
        lambda r: r.fulfill(
            status=200,
            content_type="application/json",
            body=_sample_populated_changelog_json(),
        ),
    )
    wl_page.goto(f"{base_url}/", wait_until="networkidle")
    wl_page.wait_for_selector(".watchlist-change-pill", timeout=10000)
    pill_text = wl_page.locator(".watchlist-change-pill").first.inner_text()
    assert "this week" in pill_text, f"Unexpected change pill: {pill_text!r}"
    wl_page.goto(f"{base_url}/", wait_until="networkidle")
    wl_page.wait_for_selector(".watchlist-change-pill", timeout=10000)
    wl_page.wait_for_timeout(150)
    three_pin_cls = wl_page.evaluate("window.__wgCls || 0")
    assert three_pin_cls <= 0.002, (
        f"Expected <= 0.002 routed CLS on 3-pin /, got {three_pin_cls}"
    )
    wl_title = wl_page.locator(".watchlist-title").inner_text()
    assert "saved places (3)" in wl_title.lower(), wl_title
    nested_links = wl_page.evaluate(
        "document.querySelectorAll('.watchlist-item-link button').length"
    )
    assert nested_links == 0, "Watchlist browse rows must not nest buttons"
    run_axe_checks(wl_page, "Home with Watchlist browse mode")

    # Edit -> Done before Clear all Tab order -> Remove focus -> Clear all
    edit_btn = wl_page.get_by_role("button", name="Edit", exact=True)
    edit_btn.focus()
    wl_page.keyboard.press("Enter")
    wl_page.wait_for_selector(".watchlist-remove-btn", timeout=5000)
    run_axe_checks(wl_page, "Home with Watchlist edit mode")
    wl_page.keyboard.press("Tab")
    focused_after_done = wl_page.evaluate(
        "(document.activeElement?.textContent || '').trim()"
    )
    assert focused_after_done == "Clear all", (
        f"Expected Tab from Done -> Clear all, got {focused_after_done!r}"
    )
    wl_page.locator(".watchlist-remove-btn").first.focus()
    wl_page.keyboard.press("Enter")
    wl_title_after = wl_page.locator(".watchlist-title").inner_text()
    assert "saved places (2)" in wl_title_after.lower(), wl_title_after
    focused_after_rm = wl_page.evaluate(
        "document.activeElement?.className || ''"
    )
    assert "watchlist-remove-btn" in focused_after_rm, (
        f"Expected focus on next Remove button, got {focused_after_rm!r}"
    )
    wl_page.get_by_role("button", name="Clear all", exact=True).click()
    wl_page.wait_for_function(
        "document.querySelectorAll('.watchlist-item').length === 0",
        timeout=5000,
    )
    focused_after_clear = wl_page.evaluate("document.activeElement?.id || ''")
    assert focused_after_clear == "lookup-origin", (
        f"Expected focus on #lookup-origin after Clear all, "
        f"got {focused_after_clear!r}"
    )
    assert (
        wl_page.evaluate(
            "document.documentElement.getAttribute('data-has-pins')"
        )
        is None
    )
    wl_ctx.close()

    # Verify exact 0.000 CLS on warm 3-pin returning / in an un-routed context
    warm_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    _install_cls_observer(warm_ctx)
    warm_page = warm_ctx.new_page()
    _attach_page_error_listeners(warm_page, errors)
    warm_page.goto(f"{base_url}/", wait_until="networkidle")
    warm_page.evaluate(
        """(itemsRaw) => {
            window.localStorage.setItem('wg_watchlist_v1', itemsRaw);
        }""",
        raw_store,
    )
    warm_page.goto(f"{base_url}/", wait_until="networkidle")
    warm_page.wait_for_selector(".watchlist-item-link", timeout=10000)
    warm_page.wait_for_timeout(150)
    warm_three_pin_cls = warm_page.evaluate("window.__wgCls || 0")
    assert warm_three_pin_cls == 0.0, (
        f"Expected 0.000 CLS on warm 3-pin /, got {warm_three_pin_cls}"
    )
    warm_ctx.close()

    # 4. 320x800 mobile checks: 1-row quick actions >= 44px, /near & 0.000 CLS
    m320_ctx = browser.new_context(
        viewport={"width": 320, "height": 800},
        has_touch=True,
    )
    _install_cls_observer(m320_ctx)
    m320 = m320_ctx.new_page()
    _attach_page_error_listeners(m320, errors)

    m320.goto(f"{base_url}/", wait_until="networkidle")
    m320.wait_for_timeout(150)
    m320_cold_cls = m320.evaluate("window.__wgCls || 0")
    assert m320_cold_cls <= 0.002, (
        f"Expected near-zero CLS on 320px cold /, got {m320_cold_cls}"
    )

    for mob_route in (
        "/trip/jpkyo-kyo/jptyo-tyo",
        "/station/ussfo-mlbr",
    ):
        m320.goto(f"{base_url}{mob_route}", wait_until="networkidle")
        sw = m320.evaluate("document.documentElement.scrollWidth")
        assert sw <= 320, f"320px overflow on {mob_route}: {sw}"
        qa_stats = m320.evaluate(
            """() => {
                const btns = Array.from(
                    document.querySelectorAll(
                        '.trip-quick-actions button, .trip-quick-actions a'
                    )
                );
                return btns.map((el) => {
                    const r = el.getBoundingClientRect();
                    return {
                        text: (el.textContent || '').trim(),
                        top: Math.round(r.top),
                        w: Math.round(r.width * 10) / 10,
                        h: Math.round(r.height * 10) / 10,
                    };
                });
            }"""
        )
        assert len(qa_stats) == 3, f"Expected 3 quick actions on {mob_route}"
        tops = [b["top"] for b in qa_stats]
        assert max(tops) - min(tops) <= 4, (
            f"Quick actions wrapped on 320px {mob_route}: {qa_stats}"
        )
        assert all(b["w"] >= 43.5 and b["h"] >= 43.5 for b in qa_stats), (
            f"Quick actions below 44x44 at 320px on {mob_route}: {qa_stats}"
        )

    m320.goto(
        f"{base_url}/near?lat=37.752&lon=-122.415&label=94110%20(Mission)"
        "&region=bay-area&q=94110",
        wait_until="networkidle",
    )
    m320.wait_for_selector(".near-summary-actions .pin-btn", timeout=10000)
    m320.get_by_role("button", name="Pin area", exact=True).click()
    sort_box = m320.locator(".near-sort-select").bounding_box()
    assert sort_box and sort_box["width"] >= 260 and sort_box["height"] >= 44, (
        f"Expected full-width unclipped Sort select on 320px, got {sort_box}"
    )
    near_sw = m320.evaluate("document.documentElement.scrollWidth")
    assert near_sw <= 320, f"320px overflow on /near with Pin area: {near_sw}"

    # 320px returning / with pinned near area -> 0.000 CLS
    m320.goto(f"{base_url}/", wait_until="networkidle")
    m320.wait_for_selector(".watchlist-item-link", timeout=10000)
    m320.wait_for_timeout(150)
    m320_pin_cls = m320.evaluate("window.__wgCls || 0")
    assert m320_pin_cls == 0.0, (
        f"Expected 0.000 CLS on 320px pinned /, got {m320_pin_cls}"
    )
    m320_ctx.close()

    # 5. Blocked localStorage resilience
    blk_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    blk_ctx.add_init_script(
        """(() => {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                get() {
                    throw new DOMException('Blocked', 'SecurityError');
                },
            });
        })();"""
    )
    blk_page = blk_ctx.new_page()
    _attach_page_error_listeners(blk_page, errors)
    blk_page.goto(f"{base_url}/", wait_until="networkidle")
    assert not blk_page.locator(".watchlist-slot").is_visible()
    blk_page.goto(
        f"{base_url}/trip/ussfo-embr/ussfo-daly", wait_until="networkidle"
    )
    blk_page.locator(".trip-quick-actions .pin-btn").click()
    sync_api.expect(blk_page.locator(".quick-action-status")).to_be_visible()
    blk_ctx.close()


def main() -> int:
    """Runs E2E verification and optionally spawns local wrangler dev.

    Returns:
        Exit code 0 when all checks pass.

    Raises:
        RuntimeError: If `AUTO_SPAWN` is enabled and `wrangler.json` is missing.
    """
    proc: subprocess.Popen[bytes] | None = None
    persist_dir: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _AUTO_SPAWN:
            wrangler_cfg = _REPO_ROOT / "dist" / "server" / "wrangler.json"
            if not wrangler_cfg.exists():
                raise RuntimeError(
                    "Missing dist/server/wrangler.json — run `npm run build` "
                    "first."
                )
            data_dir = _REPO_ROOT / "dist" / "client" / "data" / "v1"
            if not data_dir.exists():
                data_dir = _REPO_ROOT / "public" / "data" / "v1"
            persist_dir = tempfile.TemporaryDirectory(
                prefix="waitgrade-e2e-r2-"
            )
            _seed_local_r2(
                wrangler_cfg, pathlib.Path(persist_dir.name), data_dir
            )
            proc = subprocess.Popen(
                [
                    "npx",
                    "wrangler",
                    "dev",
                    "--config",
                    str(wrangler_cfg),
                    "--persist-to",
                    persist_dir.name,
                    "--port",
                    str(_PORT),
                    "--ip",
                    "127.0.0.1",
                ],
                cwd=str(_REPO_ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            wait_for_server(_BASE_URL, timeout_s=45.0)

        run_http_smoke(_BASE_URL)
        run_browser_e2e(_BASE_URL)
        print("ALL E2E & WORKER VERIFICATION CHECKS PASSED.")
        return 0
    finally:
        if proc is not None and proc.poll() is None:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
                proc.wait(timeout=8)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                    proc.wait(timeout=5)
                except (OSError, subprocess.TimeoutExpired):
                    pass
        if persist_dir is not None:
            persist_dir.cleanup()


if __name__ == "__main__":
    sys.exit(main())
