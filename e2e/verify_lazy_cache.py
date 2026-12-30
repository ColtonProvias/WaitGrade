"""E2E checks for retired eager snapshots and lazy route CDN caching."""

from __future__ import annotations

import collections.abc
import json
import pathlib

FetchFn = collections.abc.Callable[..., tuple[int, dict[str, str], bytes]]
ResolversFn = collections.abc.Callable[
    [],
    tuple[dict[str, str], dict[str, str], dict[str, str], dict[str, str]],
]


def _pick_station_ids(
    repo_root: pathlib.Path,
    station_map: dict[str, str],
) -> tuple[str, str, str]:
    """Returns `(featured_orig_uuid, featured_dest_uuid, non_featured_uuid)`."""
    data_root = repo_root / "public" / "data" / "v1"
    client_idx_text = (data_root / "client-index.json").read_text("utf-8")
    client_idx = json.loads(client_idx_text)
    featured_slugs = {
        s.get("slug", "").lower() for s in client_idx.get("stations", [])
    }

    featured_orig = station_map["ussfo-embr"]
    featured_dest = station_map["ussfo-daly"]

    non_featured_uuid = ""
    for candidate in ("ussfo-sbrn", "ussjc-tam", "usbrl-ctburlingame"):
        if candidate not in featured_slugs and candidate in station_map:
            non_featured_uuid = station_map[candidate]
            break
    if not non_featured_uuid:
        for slug, uuid in sorted(station_map.items()):
            if slug not in featured_slugs:
                non_featured_uuid = uuid
                break

    assert non_featured_uuid, (
        "Expected at least one non-featured station UUID in compiled resolvers"
    )
    return featured_orig, featured_dest, non_featured_uuid


def _assert_lazy_cache_headers(
    base_url: str,
    route: str,
    fetch: FetchFn,
) -> None:
    """Asserts 200, ETag, Cache-Control, CDN-Cache-Control, and 304 behavior."""
    code, hdrs, _body = fetch(f"{base_url}{route}")
    assert code == 200, f"Expected 200 for {route}, got {code}"

    etag = hdrs.get("etag", "")
    assert etag, f"Missing non-empty ETag on {route}: {hdrs}"

    cc = hdrs.get("cache-control", "")
    assert "s-maxage=86400" in cc, (
        f"Expected s-maxage=86400 in Cache-Control on {route}, got {cc!r}"
    )
    assert "stale-while-revalidate=" in cc, (
        "Expected stale-while-revalidate= in Cache-Control on "
        f"{route}, got {cc!r}"
    )

    cdn_cc = hdrs.get("cdn-cache-control", "")
    assert cdn_cc, f"Missing CDN-Cache-Control on {route}: {hdrs}"

    code304, _hdrs304, _body304 = fetch(
        f"{base_url}{route}", headers={"If-None-Match": etag}
    )
    assert code304 == 304, (
        f"Expected 304 Not Modified on If-None-Match for {route}, got {code304}"
    )


def verify_lazy_routes_and_retired_dirs(
    base_url: str,
    repo_root: pathlib.Path,
    fetch: FetchFn,
    load_compiled_resolvers: ResolversFn,
    fetch_no_redirect: (
        collections.abc.Callable[[str], tuple[int, dict[str, str]]] | None
    ) = None,
) -> None:
    """Asserts retired dirs are absent and lazy routes cache cleanly."""
    data_root = repo_root / "public" / "data" / "v1"
    for retired in ("stations", "trips", "lines"):
        retired_dir = data_root / retired
        assert not retired_dir.exists(), (
            f"Retired eager snapshot directory must not exist: {retired_dir}"
        )

    station_map, _agency_map, line_map, _loc_map = load_compiled_resolvers()
    feat_orig, feat_dest, non_feat = _pick_station_ids(repo_root, station_map)
    mainline_uuid = line_map["caltrain/mainline"]

    if fetch_no_redirect is not None:
        redir_code, redir_hdrs = fetch_no_redirect(
            f"{base_url}/line/caltrain/mainline"
        )
        assert redir_code == 301, (
            f"Expected 301 for /line/caltrain/mainline, got {redir_code}"
        )
        loc = redir_hdrs.get("location", "")
        assert loc.endswith(f"/line/{mainline_uuid}"), (
            f"Expected redirect to /line/{mainline_uuid}, got {loc!r}"
        )

    routes = [
        # Featured station & trip
        f"/station/{feat_orig}",
        f"/trip/{feat_orig}/{feat_dest}",
        f"/api/v1/station/{feat_orig}",
        f"/api/v1/trip/{feat_orig}/{feat_dest}",
        f"/badge/station/{feat_orig}.svg",
        f"/og/station/{feat_orig}.png",
        # Non-featured station & trip
        f"/station/{non_feat}",
        f"/trip/{non_feat}/{feat_dest}",
        f"/api/v1/station/{non_feat}",
        f"/api/v1/trip/{non_feat}/{feat_dest}",
        f"/badge/station/{non_feat}.svg",
        f"/og/station/{non_feat}.png",
        # Line SSR & API
        f"/line/{mainline_uuid}",
        f"/api/v1/line/{mainline_uuid}",
        "/api/v1/line/caltrain/mainline",
    ]
    for route in routes:
        _assert_lazy_cache_headers(base_url, route, fetch)
