"""E2E checks ensuring private R2-only artifacts return HTTP 404 publicly."""

from __future__ import annotations

import collections.abc

FetchNoRedirectFn = collections.abc.Callable[[str], tuple[int, dict[str, str]]]

PRIVATE_ASSET_PATHS = (
    "/data/v1/feeds/caltrain.schedule.capnp.bin",
    "/data/v1/transfers/bay-area.capnp.bin",
    "/data/v1/registry.capnp.bin",
    "/data/v1/index.json",
)


def verify_private_assets_not_served(
    base_url: str,
    fetch_no_redirect: FetchNoRedirectFn,
) -> None:
    """Asserts every private R2-only artifact path returns HTTP 404."""
    for rel_path in PRIVATE_ASSET_PATHS:
        status, headers = fetch_no_redirect(f"{base_url}{rel_path}")
        assert status == 404, (
            f"Expected 404 for private artifact {rel_path}, got {status} "
            f"(location={headers.get('location')!r})"
        )
