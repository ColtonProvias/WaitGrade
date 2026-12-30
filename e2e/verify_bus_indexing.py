"""E2E check for ADR 0004 local bus-only station indexing boundaries."""

from __future__ import annotations

import collections.abc
import json
import pathlib
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree

FetchFn = collections.abc.Callable[..., tuple[int, dict[str, str], bytes]]


def _is_local_bus_only(station: dict[str, object]) -> bool:
    if station.get("isFeatured"):
        return False
    modes = station.get("modes")
    if not isinstance(modes, list) or len(modes) == 0:
        return False
    return all(m == "BUS" for m in modes)


def _default_fetch(
    url: str,
) -> tuple[int, dict[str, str], bytes]:
    with urllib.request.urlopen(url, timeout=15) as resp:
        hdrs = {k.lower(): v for k, v in resp.headers.items()}
        return resp.status, hdrs, resp.read()


def verify_bus_indexing(
    base_url: str,
    fetch: FetchFn = _default_fetch,
    sm_locs: list[str] | None = None,
    data_dir: pathlib.Path | None = None,
) -> None:
    """Verifies BUS-only non-featured stops are noindex and not in sitemap."""
    root_data = data_dir or (
        pathlib.Path(__file__).resolve().parents[1] / "public" / "data" / "v1"
    )
    index_path = root_data / "index.json"
    if not index_path.is_file():
        print(f"[bus-indexing] SKIP: {index_path} not found")
        return

    index = json.loads(index_path.read_text("utf-8"))
    stations = index.get("stations", [])
    bus_only = [s for s in stations if _is_local_bus_only(s)]
    indexed = [s for s in stations if not _is_local_bus_only(s)]

    if sm_locs is None:
        sm_code, _, sm_body = fetch(f"{base_url}/sitemap.xml")
        assert sm_code == 200, f"Expected 200 for /sitemap.xml, got {sm_code}"
        sm_root = xml.etree.ElementTree.fromstring(sm_body.decode("utf-8"))
        sm_locs = [
            el.text
            for el in sm_root.iter()
            if el.tag.endswith("loc") and el.text
        ]

    # Check indexed hubs remain in sitemap and indexable
    for st in indexed[:3]:
        slug = st.get("slug", "")
        if not slug:
            continue
        assert any(f"/station/{slug}" in u for u in sm_locs), (
            f"Expected indexed hub /station/{slug} in /sitemap.xml"
        )
        code, hdrs, body = fetch(f"{base_url}/station/{slug}")
        assert code == 200, f"Expected 200 for /station/{slug}, got {code}"
        x_robots = hdrs.get("x-robots-tag", "").lower()
        assert "noindex" not in x_robots, (
            f"Indexed hub /station/{slug} must not emit X-Robots-Tag noindex"
        )
        html = body.decode("utf-8")
        assert 'name="robots" content="noindex' not in html, (
            f"Indexed hub /station/{slug} must not emit meta robots noindex"
        )

    if not bus_only:
        print(
            "[bus-indexing] SKIP: 0 local BUS-only non-featured stations "
            f"in {index_path} (checked {min(len(indexed), 3)} indexed hubs)"
        )
        return

    for st in bus_only:
        slug = st.get("slug", "")
        if not slug:
            continue
        assert not any(f"/station/{slug}" in u for u in sm_locs), (
            f"BUS-only non-featured /station/{slug} must not be in /sitemap.xml"
        )

    sampled = bus_only[:5]
    for st in sampled:
        slug = st.get("slug", "")
        code, hdrs, body = fetch(f"{base_url}/station/{slug}")
        assert code == 200, f"Expected 200 for /station/{slug}, got {code}"
        x_robots = hdrs.get("x-robots-tag", "").lower()
        assert "noindex" in x_robots and "follow" in x_robots, (
            f"Expected X-Robots-Tag noindex, follow on /station/{slug}, "
            f"got {x_robots!r}"
        )
        html = body.decode("utf-8")
        assert 'name="robots" content="noindex, follow"' in html, (
            f"Expected meta robots noindex, follow on /station/{slug}"
        )

    print(
        f"[bus-indexing] PASS: {len(bus_only)} BUS-only stops excluded from "
        f"/sitemap.xml; {len(sampled)} sampled returned noindex, follow"
    )


def verify_bus_indexing_fixture() -> None:
    """Exercises the non-skip path with a synthetic index and fake responses."""
    base = "https://fixture.invalid"
    stations = [
        {"slug": "fixture-hub", "isFeatured": True, "modes": ["RAIL"]},
        {"slug": "fixture-bus-stop", "isFeatured": False, "modes": ["BUS"]},
    ]
    sm_locs = [f"{base}/station/fixture-hub"]

    def make_fetch(header_robots: str, meta_robots: str) -> FetchFn:
        def fetch(url: str) -> tuple[int, dict[str, str], bytes]:
            if url.endswith("/station/fixture-bus-stop"):
                meta = f'<meta name="robots" content="{meta_robots}">'
                return 200, {"x-robots-tag": header_robots}, meta.encode()
            return 200, {}, b"<html></html>"

        return fetch

    ok = "noindex, follow"

    with tempfile.TemporaryDirectory() as tmp:
        data_dir = pathlib.Path(tmp)
        index = json.dumps({"stations": stations})
        (data_dir / "index.json").write_text(index, "utf-8")
        verify_bus_indexing(base, make_fetch(ok, ok), sm_locs, data_dir)
        # Break one signal at a time, so each noindex assertion is proven on
        # its own: dropping either check makes its run pass and fail here.
        for signal, fetch in (
            ("header", make_fetch("index, follow", ok)),
            ("meta tag", make_fetch(ok, "index, follow")),
        ):
            try:
                verify_bus_indexing(base, fetch, sm_locs, data_dir)
            except AssertionError:
                continue
            raise AssertionError(
                f"bus-indexing check must fail when only the {signal} "
                "allows indexing"
            )
    print(
        "[bus-indexing] fixture: non-skip path passes; header-only and "
        "meta-only indexable pages are each caught"
    )


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8788"
    verify_bus_indexing(target.rstrip("/"))
