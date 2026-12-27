"""Canonical entity ID, legacy redirect, sitemap, and XML checks for E2E."""

from __future__ import annotations

import collections.abc
import json
import re
import xml.etree.ElementTree

from verify_bus_indexing import verify_bus_indexing
from verify_bus_indexing import verify_bus_indexing_fixture
from verify_private_assets import verify_private_assets_not_served

_CANONICAL_ID_RE = re.compile(r"^[0-9a-hjkmnp-tv-z]{26}$")

FetchFn = collections.abc.Callable[..., tuple[int, dict[str, str], bytes]]
FetchNoRedirectFn = collections.abc.Callable[[str], tuple[int, dict[str, str]]]
ResolversFn = collections.abc.Callable[
    [],
    tuple[dict[str, str], dict[str, str], dict[str, str], dict[str, str]],
]


def verify_entity_routes(
    base_url: str,
    fetch: FetchFn,
    fetch_no_redirect: FetchNoRedirectFn,
    load_compiled_resolvers: ResolversFn,
) -> tuple[str, str]:
    """Verifies canonical UUIDs, sitemap/Atom XML, 301 redirects, and 404s.

    Returns:
        `(caltrain_uuid, mlbr_uuid)` for downstream API smoke assertions.
    """
    station_map, agency_map, line_map, loc_map = load_compiled_resolvers()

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

    def loc_id(alias: str) -> str:
        resolved = loc_map.get(alias.lower())
        assert resolved and _CANONICAL_ID_RE.match(resolved), (
            f"Expected canonical 26-char location UUID for {alias!r}, "
            f"got {resolved!r}"
        )
        return resolved

    caltrain_uuid = ag_id("caltrain")
    mainline_uuid = ln_id("caltrain/mainline")
    usoak_uuid = loc_id("usoak")
    mlbr_uuid = st_id("ussfo-mlbr")
    embr_uuid = st_id("ussfo-embr")
    daly_uuid = st_id("ussfo-daly")
    tsq_uuid = st_id("times-sq-42-st")
    sbrn_uuid = st_id("ussfo-sbrn")
    zrh_uuid = st_id("chzrh-hb")
    brn_uuid = st_id("chbrn-brn")

    # Canonical opaque entity URLs must return direct 200 (no redirect hop)
    for canonical_route in [
        f"/station/{mlbr_uuid}",
        f"/station/{embr_uuid}",
        f"/agency/{caltrain_uuid}",
        f"/line/{mainline_uuid}",
        f"/location/{usoak_uuid}",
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
    assert any(f"/location/{usoak_uuid}" in u for u in sm_locs), (
        f"Expected /location/{usoak_uuid} inside /sitemap.xml"
    )
    assert not any("/location/usoak" in u for u in sm_locs), (
        "Legacy /location/usoak must not appear in /sitemap.xml"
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
    verify_bus_indexing(base_url, fetch, sm_locs)
    verify_bus_indexing_fixture()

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
        ("/trip/chzrh-hb/chbrn-brn", f"/trip/{zrh_uuid}/{brn_uuid}"),
        ("/agency/caltrain", f"/agency/{caltrain_uuid}"),
        ("/agency/Caltrain", f"/agency/{caltrain_uuid}"),
        ("/line/caltrain/mainline", f"/line/{mainline_uuid}"),
        ("/line/Caltrain/Mainline", f"/line/{mainline_uuid}"),
        ("/location/usoak?foo=1", f"/location/{usoak_uuid}?foo=1"),
        ("/location/oakland-ca", f"/location/{usoak_uuid}"),
        ("/location/USOAK", f"/location/{usoak_uuid}"),
        (f"/location/{usoak_uuid.upper()}", f"/location/{usoak_uuid}"),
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
        assert r_hdrs.get("x-waitgrade-spec") == "0.4", (
            f"Missing spec header 0.4 on 301 {legacy}"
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
        "/og/trip/chzrh-hb/chbrn-brn.png?service=bogus",
    ]:
        b_code, b_hdrs, _ = fetch(f"{base_url}{bogus_route}")
        assert b_code == 404, f"Expected 404 for {bogus_route}, got {b_code}"
        assert b_hdrs.get("cache-control") == "no-store", (
            f"Expected no-store on {bogus_route}, "
            f"got {b_hdrs.get('cache-control')}"
        )

    verify_private_assets_not_served(base_url, fetch_no_redirect)

    return caltrain_uuid, mlbr_uuid
