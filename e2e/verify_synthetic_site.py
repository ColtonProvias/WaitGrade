"""Dynamic E2E verification suite for synthetic PR snapshots."""

from __future__ import annotations

import collections.abc
import dataclasses
import json
import pathlib
import xml.etree.ElementTree

from playwright import sync_api
from verify_bus_indexing import verify_bus_indexing
from verify_bus_indexing import verify_bus_indexing_fixture
from verify_meta_sidecars import verify_meta_and_sidecars
from verify_private_assets import verify_private_assets_not_served

FetchFn = collections.abc.Callable[..., tuple[int, dict[str, str], bytes]]
FetchNoRedirectFn = collections.abc.Callable[[str], tuple[int, dict[str, str]]]
AxeFn = collections.abc.Callable[[sync_api.Page, str], None]
AttachListenersFn = collections.abc.Callable[..., None]


@dataclasses.dataclass(frozen=True)
class SyntheticTargets:
    """Routes and entities discovered from compiled synthetic snapshots."""

    feed_id: str
    agency_eid: str | None
    line_eid: str | None
    line_alias: str | None
    location_id: str | None
    orig_slug: str
    dest_slug: str
    sample_lat: float | None
    sample_lon: float | None
    station_slugs: tuple[str, ...]


def _pick_trip_pair(
    stations: list[dict[str, object]],
) -> tuple[dict[str, object], dict[str, object]]:
    """Selects two distinct stations, preferring a pair sharing a feed."""
    by_feed: dict[str, list[dict[str, object]]] = {}
    for st in stations:
        if not st.get("slug"):
            continue
        feeds = st.get("feeds")
        if isinstance(feeds, list):
            for fid in feeds:
                by_feed.setdefault(str(fid), []).append(st)
    for group in by_feed.values():
        if len(group) >= 2:
            featured = [s for s in group if s.get("isFeatured")]
            pool = featured if len(featured) >= 2 else group
            return pool[0], pool[1]
    valid = [s for s in stations if s.get("slug")]
    assert len(valid) >= 2, (
        f"Expected at least 2 stations in index.json, found {len(valid)}"
    )
    return valid[0], valid[1]


def discover_synthetic_targets(v1_dir: pathlib.Path) -> SyntheticTargets:
    """Discovers agencies, lines, locations, and stations from v1 snapshots."""
    meta = json.loads((v1_dir / "meta.json").read_text("utf-8"))
    index = json.loads((v1_dir / "index.json").read_text("utf-8"))
    entity_idx = json.loads((v1_dir / "entity-index.json").read_text("utf-8"))

    feed_meta = meta.get("feedMeta") or {}
    assert feed_meta, f"Expected non-empty feedMeta in {v1_dir / 'meta.json'}"
    feed_id = sorted(str(k) for k in feed_meta)[0]

    agencies = entity_idx.get("agencies") or {}
    agency_eid = next(iter(sorted(agencies)), None)

    lines = entity_idx.get("lines") or {}
    line_eid = next(iter(sorted(lines)), None)
    line_alias: str | None = None
    if line_eid and isinstance(lines.get(line_eid), dict):
        entry = lines[line_eid]
        if entry.get("feedId") and entry.get("lineSlug"):
            line_alias = f"{entry['feedId']}/{entry['lineSlug']}"

    locations = entity_idx.get("locations") or {}
    location_id: str | None = None
    if locations:
        loc_eid = sorted(locations)[0]
        loc_entry = locations.get(loc_eid)
        if isinstance(loc_entry, dict) and loc_entry.get("locode"):
            location_id = str(loc_entry["locode"]).lower()
        else:
            location_id = loc_eid

    stations = index.get("stations") or []
    orig_st, dest_st = _pick_trip_pair(stations)
    lat = orig_st.get("lat")
    lon = orig_st.get("lon")
    sample_lat = float(lat) if isinstance(lat, (int, float)) else None
    sample_lon = float(lon) if isinstance(lon, (int, float)) else None
    slugs = tuple(str(s["slug"]) for s in stations if s.get("slug"))

    return SyntheticTargets(
        feed_id=feed_id,
        agency_eid=agency_eid,
        line_eid=line_eid,
        line_alias=line_alias,
        location_id=location_id,
        orig_slug=str(orig_st["slug"]),
        dest_slug=str(dest_st["slug"]),
        sample_lat=sample_lat,
        sample_lon=sample_lon,
        station_slugs=slugs,
    )


def _assert_json_etag_route(
    base_url: str,
    route: str,
    fetch: FetchFn,
) -> dict[str, object]:
    """Asserts 200 JSON response with CORS, nosniff, ETag, and 304 support."""
    code, hdrs, body = fetch(f"{base_url}{route}")
    assert code == 200, f"Expected 200 for {route}, got {code}"
    assert "application/json" in hdrs.get("content-type", ""), (
        f"Expected JSON content-type on {route}, got {hdrs}"
    )
    assert hdrs.get("access-control-allow-origin") == "*", (
        f"Missing CORS header on {route}"
    )
    assert hdrs.get("x-content-type-options") == "nosniff", (
        f"Missing nosniff header on {route}"
    )
    etag = hdrs.get("etag")
    assert etag, f"Missing ETag header on {route}"
    code304, _, _ = fetch(f"{base_url}{route}", headers={"If-None-Match": etag})
    assert code304 == 304, (
        f"Expected 304 on If-None-Match for {route}, got {code304}"
    )
    return json.loads(body.decode("utf-8"))


def _run_synthetic_http_checks(
    base_url: str,
    v1_dir: pathlib.Path,
    targets: SyntheticTargets,
    fetch: FetchFn,
    fetch_no_redirect: FetchNoRedirectFn,
) -> None:
    """Runs dynamic HTTP, API, SVG, robots/sitemap, and privacy checks."""
    verify_meta_and_sidecars(v1_dir)
    for retired in ("stations", "trips", "lines"):
        retired_dir = v1_dir / retired
        assert not retired_dir.exists(), (
            f"Retired eager snapshot dir must not exist: {retired_dir}"
        )

    h_code, h_hdrs, h_body = fetch(f"{base_url}/api/v1/health")
    assert h_code == 200, f"Expected 200 for /api/v1/health, got {h_code}"
    assert h_hdrs.get("cache-control") == "no-store"
    assert json.loads(h_body.decode("utf-8")).get("ok") is True

    html_routes = [
        "/",
        "/about",
        "/methodology",
        "/terms",
        "/spec",
        "/agencies",
        "/changes",
        "/design",
        "/explore",
        "/near",
        f"/agency/{targets.feed_id}",
        f"/station/{targets.orig_slug}",
        f"/station/{targets.dest_slug}",
        f"/trip/{targets.orig_slug}/{targets.dest_slug}",
    ]
    if targets.line_eid:
        html_routes.append(f"/line/{targets.line_eid}")
    if targets.location_id:
        html_routes.append(f"/location/{targets.location_id}")

    for route in html_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "text/html" in hdrs.get("content-type", ""), (
            f"Expected HTML for {route}, got {hdrs}"
        )
        assert len(body) > 500, f"Unexpectedly small HTML on {route}"
        if route == "/changes" or route.startswith(
            ("/agency/", "/line/", "/station/", "/trip/")
        ):
            assert hdrs.get("x-frame-options") == "DENY", route
            assert hdrs.get("x-content-type-options") == "nosniff", route

    api_routes = [
        "/api/v1/stations",
        "/api/v1/agencies",
        "/api/v1/sources",
        "/api/v1/changes",
        f"/api/v1/agency/{targets.feed_id}",
        f"/api/v1/station/{targets.orig_slug}",
        f"/api/v1/trip/{targets.orig_slug}/{targets.dest_slug}",
    ]
    if targets.line_eid:
        api_routes.append(f"/api/v1/line/{targets.line_eid}")
    if targets.sample_lat is not None and targets.sample_lon is not None:
        api_routes.append(
            f"/api/v1/near?lat={targets.sample_lat:.4f}"
            f"&lon={targets.sample_lon:.4f}"
        )

    for route in api_routes:
        data = _assert_json_etag_route(base_url, route, fetch)
        if route == "/api/v1/agencies":
            feeds = data.get("feeds")
            assert isinstance(feeds, list) and feeds, data
        if route == "/api/v1/stations":
            stations = data.get("stations")
            assert isinstance(stations, list) and stations, data
        if route.startswith("/api/v1/near?"):
            assert data.get("covered") is True, data

    for asset in ("/data/v1/client-index.json", "/data/v1/geo/index.json"):
        code, _hdrs, body = fetch(f"{base_url}{asset}")
        assert code == 200, f"Expected 200 for {asset}, got {code}"
        assert isinstance(json.loads(body.decode("utf-8")), dict), asset

    svg_routes = [
        "/badge/custom.svg?wd=A&we=B",
        f"/badge/station/{targets.orig_slug}.svg",
        f"/badge/trip/{targets.orig_slug}/{targets.dest_slug}.svg",
    ]
    for route in svg_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "image/svg+xml" in hdrs.get("content-type", ""), route
        assert hdrs.get("x-content-type-options") == "nosniff", route
        text = body.decode("utf-8")
        assert "<svg" in text and text.endswith("</svg>"), route

    rob_code, _, rob_body = fetch(f"{base_url}/robots.txt")
    assert rob_code == 200
    assert "/sitemap.xml" in rob_body.decode("utf-8")

    sm_code, _, sm_body = fetch(f"{base_url}/sitemap.xml")
    assert sm_code == 200
    sm_root = xml.etree.ElementTree.fromstring(sm_body.decode("utf-8"))
    sm_locs = [
        el.text for el in sm_root.iter() if el.tag.endswith("loc") and el.text
    ]

    verify_private_assets_not_served(base_url, fetch_no_redirect, v1_dir)
    verify_bus_indexing(base_url, fetch, sm_locs, v1_dir)
    verify_bus_indexing_fixture()

    print(
        f"[synthetic-http] Verified {len(html_routes)} HTML routes, "
        f"{len(api_routes)} API routes (ETag 304), {len(svg_routes)} SVGs, "
        "private assets, and bus indexing."
    )


def _run_synthetic_browser_checks(
    base_url: str,
    targets: SyntheticTargets,
    run_axe_checks: AxeFn,
    attach_listeners: AttachListenersFn,
) -> None:
    """Runs Chromium smoke, axe-core, and 390px overflow checks."""
    errors: list[str] = []
    routes = [
        "/",
        "/agencies",
        f"/agency/{targets.feed_id}",
        f"/station/{targets.orig_slug}",
        f"/trip/{targets.orig_slug}/{targets.dest_slug}",
    ]
    with sync_api.sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            desk_ctx = browser.new_context(
                viewport={"width": 1280, "height": 800}
            )
            page = desk_ctx.new_page()
            attach_listeners(page, errors)
            for route in routes:
                page.goto(f"{base_url}{route}", wait_until="networkidle")
                assert page.locator("main#main-content").count() == 1, route
                run_axe_checks(page, f"synthetic {route}")
            desk_ctx.close()

            mob_ctx = browser.new_context(
                viewport={"width": 390, "height": 844}
            )
            mob_page = mob_ctx.new_page()
            attach_listeners(mob_page, errors)
            for route in ("/", f"/station/{targets.orig_slug}"):
                mob_page.goto(f"{base_url}{route}", wait_until="networkidle")
                sw = mob_page.evaluate("document.documentElement.scrollWidth")
                assert sw <= 390, f"390px overflow on {route}: {sw}"
            mob_ctx.close()
        finally:
            browser.close()

    assert not errors, (
        "Unexpected synthetic browser/console/network errors:\n"
        + "\n".join(errors)
    )
    print(
        f"[synthetic-browser] Verified {len(routes)} desktop routes (axe-core) "
        "and 390px mobile overflow with zero console/network errors."
    )


def run_synthetic_verification(
    base_url: str,
    repo_root: pathlib.Path,
    fetch: FetchFn,
    fetch_no_redirect: FetchNoRedirectFn,
    run_axe_checks: AxeFn,
    attach_listeners: AttachListenersFn,
) -> None:
    """Runs the full dynamic synthetic E2E verification suite."""
    v1_dir = repo_root / "public" / "data" / "v1"
    targets = discover_synthetic_targets(v1_dir)
    _run_synthetic_http_checks(
        base_url, v1_dir, targets, fetch, fetch_no_redirect
    )
    _run_synthetic_browser_checks(
        base_url, targets, run_axe_checks, attach_listeners
    )
    print("ALL SYNTHETIC E2E & WORKER VERIFICATION CHECKS PASSED.")
