"""E2E checks ensuring private R2-only artifacts return HTTP 404 publicly."""

from __future__ import annotations

import collections.abc
import json
import pathlib

FetchNoRedirectFn = collections.abc.Callable[[str], tuple[int, dict[str, str]]]

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
ALWAYS_PRIVATE_ASSET_PATHS = (
    "/data/v1/registry.capnp.bin",
    "/data/v1/index.json",
)


def build_private_asset_paths(
    data_dir: pathlib.Path | None = None,
) -> tuple[str, ...]:
    """Builds private R2-only asset paths from compiled `v1/meta.json`."""
    v1_dir = data_dir or (_REPO_ROOT / "public" / "data" / "v1")
    meta_path = v1_dir / "meta.json"
    assert meta_path.is_file(), f"Missing meta.json at {meta_path}"
    meta = json.loads(meta_path.read_text("utf-8"))

    paths: list[str] = []
    feed_meta = meta.get("feedMeta")
    if isinstance(feed_meta, dict) and feed_meta:
        first_feed = sorted(str(fid) for fid in feed_meta)[0]
        paths.append(f"/data/v1/feeds/{first_feed}.schedule.capnp.bin")
    else:
        raise AssertionError(f"Expected non-empty feedMeta in {meta_path}")

    regions = meta.get("transferRegions")
    if isinstance(regions, list) and regions:
        first_region = sorted(str(rid) for rid in regions)[0]
        paths.append(f"/data/v1/transfers/{first_region}.capnp.bin")

    paths.extend(ALWAYS_PRIVATE_ASSET_PATHS)
    return tuple(paths)


def verify_private_assets_not_served(
    base_url: str,
    fetch_no_redirect: FetchNoRedirectFn,
    data_dir: pathlib.Path | None = None,
) -> None:
    """Asserts every private R2-only artifact path returns HTTP 404."""
    for rel_path in build_private_asset_paths(data_dir):
        status, headers = fetch_no_redirect(f"{base_url}{rel_path}")
        assert status == 404, (
            f"Expected 404 for private artifact {rel_path}, got {status} "
            f"(location={headers.get('location')!r})"
        )
