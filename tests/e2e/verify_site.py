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

from playwright import sync_api

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
_PORT = int(os.environ.get("WAITGRADE_E2E_PORT", "8788"))
_BASE_URL = os.environ.get("WAITGRADE_BASE_URL", f"http://127.0.0.1:{_PORT}")
_AUTO_SPAWN = os.environ.get("WAITGRADE_AUTO_SPAWN", "1") == "1"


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
    html_routes = [
        "/",
        "/about",
        "/spec",
        "/sources",
        "/design",
        "/explore",
        "/station/ussfo-mlbr",
        "/station/ussjc-rdw",
        "/station/ussfo-powl",
        "/station/usnwk-nwk",
        "/station/usnyc-gct",
        "/station/uschi-cus",
        "/station/uschi-clk",
        "/location/oakland-ca",
        "/location/new-york-ny",
        "/location/millbrae-ca",
        "/trip/ussfo-embr/ussfo-daly",
        "/trip/ussjc-rdw/ussjc-mtv",
        "/trip/ussfo-powl/usoak-mcar",
        "/trip/usnyc-tsq/usnyc-usq",
        "/trip/uschi-clk/uschi-ord",
        "/trip/uschi-cus/uschi-npv",
        "/trip/ussjc-snv/ussfo-sfo",
        "/trip/ussfo-embr/ussjc-bery",
        "/trip/uschi-cus/uschi-ord",
        "/trip/ussjc-snv/usamr-gnb",
        "/trip/jptyo-tyo/jposa-sos",
        "/trip/jpkyo-kyo/jptyo-tyo",
        "/station/usbos-bos",
        "/station/cator-un",
        "/station/ussea-sea",
        "/station/camtr-gct",
        "/trip/cator-un/camis-yyz",
        "/trip/ussea-wlk/usstc-sea",
        "/trip/camtr-gct/cabrs-brs",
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
        if route in {"/", "/sources"}:
            seo_text = body.decode("utf-8")
            assert '<link rel="canonical"' in seo_text, (
                f"Missing canonical link tag on {route}"
            )
            assert 'property="og:title"' in seo_text, (
                f"Missing Open Graph title meta on {route}"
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
        if route == "/sources":
            sources_text = body.decode("utf-8")
            for required_src in [
                "Metra",
                "City and County of San Francisco",
                "Welding",
                "Osuna",
                "Braille Institute",
                "Curated Timetable Estimate",
            ]:
                assert required_src in sources_text, (
                    f"Missing attribution {required_src!r} on /sources"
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

    # Robots policy file must be served
    rob_code, _, rob_body = fetch(f"{base_url}/robots.txt")
    assert rob_code == 200, f"Expected 200 for /robots.txt, got {rob_code}"
    assert b"User-agent: *" in rob_body, "Expected User-agent: * in /robots.txt"

    # Removed pages must return HTTP 404 with custom noindex page
    for removed in ["/studio", "/calculator", "/line/caltrain/mainline"]:
        code404, _, body404 = fetch(f"{base_url}{removed}")
        assert code404 == 404, (
            f"Expected 404 for removed route {removed}, got {code404}"
        )
        assert b"Page not found" in body404 and b"noindex" in body404, (
            f"Expected custom noindex 404 body for {removed}"
        )

    # Legacy alias & uppercase HTML URLs must 301 redirect cleanly
    redirect_cases = [
        ("/station/millbrae", "/station/ussfo-mlbr"),
        ("/station/USSFO-MLBR", "/station/ussfo-mlbr"),
        ("/trip/kyoto/tokyo", "/trip/jpkyo-kyo/jptyo-tyo"),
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

    # Self-trips must return 404 no-store (never 301 redirect loops)
    self_code, self_hdrs, _ = fetch(f"{base_url}/trip/ussfo-mlbr/ussfo-mlbr")
    assert self_code == 404, f"Expected 404 for self-trip, got {self_code}"
    assert self_hdrs.get("cache-control") == "no-store", (
        "Expected no-store on self-trip 404, "
        f"got {self_hdrs.get('cache-control')}"
    )

    # Unknown ?service= filters must return 404 no-store
    for bogus_route in [
        "/api/v1/station/usbrl-ctburlingame?service=bogus",
        "/badge/station/usbrl-ctburlingame.svg?service=bogus",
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
        "/api/v1/sources",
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
        "/api/v1/trip/ussjc-snv/usamr-gnb",
        "/api/v1/od/bart/EMBR/DALY",
        "/api/v1/od/bart/POWL/MCAR",
        "/api/v1/station/cator-un",
        "/api/v1/station/ussea-sea",
        "/api/v1/trip/cator-un/camis-yyz",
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
        if route == "/api/v1/stations":
            station_count = len(data["stations"])
            assert station_count >= 1500, (
                f"Expected >= 1500 indexed stations, got {station_count}"
            )
            feed_meta = data.get("feedMeta", {})
            assert len(feed_meta) == 47, (
                f"Expected 47 feedMeta entries, got {len(feed_meta)}"
            )
        if route == "/api/v1/sources":
            assert len(data.get("feeds", [])) == 47, (
                f"Expected 47 feeds on /api/v1/sources, got {data}"
            )
            assert len(data.get("curated", [])) == 1, (
                f"Expected 1 curated entry on /api/v1/sources, got {data}"
            )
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
            "/api/v1/trip/ussjc-snv/usamr-gnb",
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
            if route == "/api/v1/trip/ussjc-snv/usamr-gnb":
                assert summary.get("spansMultipleDays") is True, (
                    "Expected spansMultipleDays=True on "
                    f"Sunnyvale->Greensburg: {summary}"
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


def _make_console_error_handler(
    errors: list[str],
) -> collections.abc.Callable[[sync_api.ConsoleMessage], None]:
    """Creates a listener that records browser console error messages.

    Args:
        errors: Mutable list receiving formatted console error descriptions.

    Returns:
        Callback suitable for `page.on("console", ...)`.
    """

    def handle_console(msg: sync_api.ConsoleMessage) -> None:
        if msg.type == "error":
            errors.append(f"console.{msg.type}: {msg.text}")

    return handle_console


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
        mobile_page.on("pageerror", _make_page_error_handler(errors))
        mobile_page.on("console", _make_console_error_handler(errors))

        for route in [
            "/",
            "/about",
            "/spec",
            "/sources",
            "/design",
            "/explore",
            "/station/ussfo-mlbr",
            "/station/ussjc-snv",
            "/station/usnyc-tsq",
            "/location/oakland-ca",
            "/trip/ussfo-embr/ussfo-daly",
            "/trip/usnyc-tsq/usnyc-usq",
            "/trip/jpkyo-kyo/jptyo-tyo",
            "/trip/ussjc-snv/usamr-gnb",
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

        # Trip options click & grade explanation on /trip/jpkyo-kyo/jptyo-tyo
        mobile_page.goto(
            f"{base_url}/trip/jpkyo-kyo/jptyo-tyo", wait_until="networkidle"
        )
        assert mobile_page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on mobile trip page"
        )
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
            'summary:has-text("Share, Cite & Embed Badge")'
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
        page.on("pageerror", _make_page_error_handler(errors))
        page.on("console", _make_console_error_handler(errors))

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

        page.locator("form button[type='submit']").first.click()
        page.wait_for_function(
            "window.location.pathname.startsWith('/trip/ussjc-rdw/ussjc-mtv')",
            timeout=15000,
        )
        page.wait_for_selector("h1", timeout=10000)
        rdw_body = page.inner_text("body")
        for expected_tok in [
            "AM Peak",
            "Midday",
            "PM Peak",
            "Evening",
            "Saturday",
            "Reverse trip",
            "Share, Cite & Embed Badge",
            "ride",
        ]:
            assert expected_tok in rdw_body, (
                f"Expected {expected_tok!r} on Redwood City -> Mountain View"
            )

        # Toggle WE explanation & Saturday schedule bar on trip page
        explain_sec = page.locator(".trip-explain-block")
        explain_sec.get_by_role("button", name="WE", exact=True).click()
        page.wait_for_function(
            "document.querySelector('.trip-explain-title')"
            "?.textContent?.includes('Why WE')",
            timeout=10000,
        )
        sat_btn = page.locator(".trip-sched-section").get_by_role(
            "button", name="Saturday", exact=True
        )
        sat_btn.click()
        assert sat_btn.get_attribute("aria-pressed") == "true", (
            "Expected Saturday button to set aria-pressed=true"
        )

        # Station tab on Home -> /station/ussfo-mlbr
        page.goto(f"{base_url}/", wait_until="networkidle")
        page.get_by_role("tab", name="Station", exact=True).click()
        assert page.locator("#lookup-dest").count() == 0, (
            "Station tab should hide destination combobox"
        )
        st_box = page.locator("#lookup-origin")
        st_box.click()
        st_box.fill("Millbrae")
        page.locator(
            "#lookup-origin-list button[role='option']",
            has_text="Millbrae",
        ).first.click()
        page.locator("form button[type='submit']").first.click()
        page.wait_for_function(
            "window.location.pathname.startsWith('/station/ussfo-mlbr')",
            timeout=15000,
        )

        # Station page: UN/LOCODE badge, location link, collapsed lines, spine
        page.wait_for_selector("h1", timeout=10000)
        st_text = page.inner_text("body")
        assert "USSFO-MLBR" in st_text, "Missing USSFO-MLBR code on station"
        assert page.locator('a[href="/location/millbrae-ca"]').count() >= 1, (
            "Missing /location/millbrae-ca link on Millbrae station page"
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
        expanded_text = page.inner_text("body")
        assert "From " in expanded_text and "Toward " in expanded_text, (
            "Expected continuous through-line From / Toward labels"
        )

        # Location page: /location/oakland-ca
        page.goto(f"{base_url}/location/oakland-ca", wait_until="networkidle")
        oakland_links = page.locator('a[href^="/station/usoak-"]')
        assert oakland_links.count() >= 9, (
            f"Expected >= 9 Oakland station links, got {oakland_links.count()}"
        )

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
            "document.body.innerText.includes('Kyoto Station') || "
            "document.body.innerText.includes('JPKYO-KYO')",
            timeout=10000,
        )
        search_box = page.get_by_label(
            "Search stations, codes, cities, or transit agencies"
        )
        search_box.fill("JPKYO-KYO")
        page.wait_for_function(
            "document.querySelectorAll('a.explore-station-card').length === 1",
            timeout=10000,
        )
        search_box.fill("")
        region_group.get_by_role("button", name="Toronto", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Union Station') || "
            "document.body.innerText.includes('CATOR-UN')",
            timeout=10000,
        )

        # Trip page: linked stations, wait-colored ticks, compact container bar
        page.goto(
            f"{base_url}/trip/jpkyo-kyo/jptyo-tyo", wait_until="networkidle"
        )
        assert page.locator('a[href="/station/jpkyo-kyo"]').count() >= 1, (
            "Missing link from origin station name to /station/jpkyo-kyo"
        )
        assert page.locator('a[href="/station/jptyo-tyo"]').count() >= 1, (
            "Missing link from destination station name to /station/jptyo-tyo"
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
        nyc_body = page.inner_text("body")
        for expected_tok in ["AM Peak", "Midday", "PM Peak", "ride"]:
            assert expected_tok in nyc_body, (
                f"Expected {expected_tok!r} on Times Sq -> Union Sq"
            )
        assert page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on Times Sq -> Union Sq"
        )

        # Multi-hop cross-country trip: Sunnyvale -> Greensburg
        page.goto(
            f"{base_url}/trip/ussjc-snv/usamr-gnb", wait_until="networkidle"
        )
        multihop_body = page.inner_text("body")
        for expected_tok in [
            "Representative journey & transfers",
            "Multi-day",
            "07:00\u201309:00",
            "Why WD",
        ]:
            assert expected_tok in multihop_body, (
                f"Expected {expected_tok!r} on Sunnyvale -> Greensburg"
            )
        leg_count = page.locator(".trip-journey-leg").count()
        assert leg_count >= 4, (
            "Expected >= 4 journey legs on Sunnyvale -> Greensburg, "
            f"got {leg_count}"
        )
        assert page.locator(".trip-journey-leg-grade").count() >= 4, (
            "Missing per-leg WaitGrade badges on Sunnyvale -> Greensburg"
        )
        assert page.locator(".trip-journey-calc").count() == 1, (
            "Missing transfer calculation note on Sunnyvale -> Greensburg"
        )
        assert page.locator(".trip-explain-block").count() == 1, (
            "Missing .trip-explain-block on Sunnyvale -> Greensburg"
        )

        # Same-feed 1-transfer corridor: Embarcadero -> Berryessa
        page.goto(
            f"{base_url}/trip/ussfo-embr/ussjc-bery", wait_until="networkidle"
        )
        bart_xfer_body = page.inner_text("body")
        for expected_tok in [
            "Representative journey & transfers",
            "Why WD",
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

        ctx.close()
        browser.close()

        assert not errors, "Browser errors detected:\n" + "\n".join(errors)
        print(
            "[browser-desktop] Passed Home tabs, Station UN/LOCODE & spines, "
            "Location page, Explore busiest-10 & Japan, Trip wait chart, "
            "and Design lockup checks."
        )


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
