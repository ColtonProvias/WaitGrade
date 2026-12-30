"""Paginated /api/v1/stations E2E assertions imported by verify_site.py."""

from collections.abc import Callable
import json
import re
from typing import Any

from playwright import sync_api


def verify_paginated_stations_api(
    base_url: str,
    default_payload: dict[str, Any],
    fetch: Callable[..., tuple[int, dict[str, str], bytes]],
    expected_feed_count: int,
) -> None:
    """Validates paginated /api/v1/stations responses, cursors, and errors."""
    total = default_payload.get("total", 0)
    limit = default_payload.get("limit", 0)
    stations = default_payload.get("stations", [])
    assert total >= 1500, f"Expected total >= 1500, got {total}"
    assert 1 <= limit <= 100, f"Unexpected limit {limit}"
    assert len(stations) <= limit, (
        f"Expected len(stations) <= {limit}, got {len(stations)}"
    )
    assert default_payload.get("hasMore") is True, (
        "Expected hasMore=True on default /api/v1/stations page"
    )
    next_cursor = default_payload.get("nextCursor")
    assert isinstance(next_cursor, str) and next_cursor, (
        f"Missing nextCursor on default page: {default_payload}"
    )
    feed_meta = default_payload.get("feedMeta", {})
    assert len(feed_meta) == expected_feed_count, (
        f"Expected {expected_feed_count} feedMeta entries, got {len(feed_meta)}"
    )

    # Bounded regional query
    reg_code, _reg_hdrs, reg_body = fetch(
        f"{base_url}/api/v1/stations?region=bay-area&limit=10"
    )
    assert reg_code == 200, f"Expected 200 on ?region=bay-area, got {reg_code}"
    reg_data = json.loads(reg_body.decode("utf-8"))
    assert reg_data.get("region") == "bay-area", reg_data
    reg_stations = reg_data.get("stations", [])
    assert 1 <= len(reg_stations) <= 10, (
        f"Expected 1..10 bay-area stations, got {len(reg_stations)}"
    )
    assert all(st.get("region") == "bay-area" for st in reg_stations), (
        "Expected all ?region=bay-area stations to match region"
    )

    # Search query (?q=)
    q_code, _q_hdrs, q_body = fetch(
        f"{base_url}/api/v1/stations?q=millbrae&limit=10"
    )
    assert q_code == 200, f"Expected 200 on ?q=millbrae, got {q_code}"
    q_data = json.loads(q_body.decode("utf-8"))
    q_stations = q_data.get("stations", [])
    assert any("millbrae" in st.get("name", "").lower() for st in q_stations), (
        f"Expected Millbrae in ?q=millbrae results: {q_stations}"
    )

    # Cursor next-page check
    p1_slugs = {st["slug"] for st in stations}
    p2_code, _p2_hdrs, p2_body = fetch(
        f"{base_url}/api/v1/stations?cursor={next_cursor}&limit={limit}"
    )
    assert p2_code == 200, f"Expected 200 on cursor next page, got {p2_code}"
    p2_data = json.loads(p2_body.decode("utf-8"))
    p2_stations = p2_data.get("stations", [])
    assert 1 <= len(p2_stations) <= limit, (
        f"Expected 1..{limit} stations on page 2, got {len(p2_stations)}"
    )
    p2_slugs = {st["slug"] for st in p2_stations}
    assert p1_slugs.isdisjoint(p2_slugs), (
        f"Page 1 and Page 2 overlap: {p1_slugs & p2_slugs}"
    )

    # Invalid parameters return 400 with Cache-Control: no-store
    bad_code, bad_hdrs, _bad_body = fetch(
        f"{base_url}/api/v1/stations?limit=999"
    )
    assert bad_code == 400, f"Expected 400 on ?limit=999, got {bad_code}"
    assert "no-store" in bad_hdrs.get("cache-control", ""), (
        f"Expected Cache-Control: no-store on 400 response: {bad_hdrs}"
    )


def assert_api_only_station_listed(
    page: sync_api.Page,
    base_url: str,
    api_payload: dict[str, Any],
    option_selector: str = "#lookup-origin-list button[role='option']",
) -> None:
    """Asserts a station absent from client-index.json is suggested via the API.

    Proves /api/v1/stations results are merged into the lookup suggestions:
    only stations whose slug and name are both missing from client-index.json
    count, and suggestion names must match exactly, so a featured station
    cannot satisfy it.
    """
    index = page.request.get(f"{base_url}/data/v1/client-index.json").json()
    featured = index.get("stations", [])
    slugs = {s.get("slug") for s in featured}
    names = {s.get("name") for s in featured}
    api_only = [
        str(s["name"])
        for s in api_payload.get("stations", [])
        if s.get("name")
        and s.get("slug") not in slugs
        and s.get("name") not in names
    ]
    assert api_only, "Expected an API station absent from client-index.json"
    # Exact name match: "Broadway" must not match a featured "Broadway Jct".
    pattern = re.compile(
        "^(?:" + "|".join(re.escape(name) for name in api_only) + ")$"
    )
    shown = page.locator(f"{option_selector} .lookup-option-name")
    sync_api.expect(shown.filter(has_text=pattern)).not_to_have_count(0)
