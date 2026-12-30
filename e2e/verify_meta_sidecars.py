"""Assertions for compiled `v1/meta.json` and its lazy sidecar files."""

from __future__ import annotations

import json
import pathlib

META_MAX_BYTES = 51_200
SIDECAR_MAX_BYTES = 256 * 1024


def verify_meta_and_sidecars(v1_dir: pathlib.Path) -> None:
    """Verifies `meta.json`, sidecars, and all 64 ID buckets under `v1_dir`."""
    meta_path = v1_dir / "meta.json"
    assert meta_path.is_file(), "missing meta.json"
    assert meta_path.stat().st_size < META_MAX_BYTES, "meta.json exceeds cap"
    meta = json.loads(meta_path.read_text("utf-8"))
    assert meta.get("schemaVersion") == 3
    bucket_count = meta.get("idBucketCount")
    assert isinstance(bucket_count, int) and 64 <= bucket_count <= 4096
    assert (bucket_count & (bucket_count - 1)) == 0
    prefix_bits = meta.get("idBucketPrefixBits")
    if prefix_bits is not None:
        assert (1 << prefix_bits) == bucket_count
    hex_width = ((bucket_count.bit_length() - 1) + 3) // 4
    assert "stationImportance" not in meta
    assert "featuredTripKeys" not in meta
    assert all(
        (v1_dir / "ids" / f"{i:0{hex_width}x}.json").is_file()
        for i in range(bucket_count)
    )

    importance_path = v1_dir / "station-importance.json"
    assert importance_path.is_file(), "missing station-importance.json"
    assert importance_path.stat().st_size <= SIDECAR_MAX_BYTES
    importance = json.loads(importance_path.read_text("utf-8"))
    assert importance.get("schemaVersion") == 1
    assert isinstance(importance.get("stations"), dict)

    featured_path = v1_dir / "featured-trips.json"
    assert featured_path.is_file(), "missing featured-trips.json"
    assert featured_path.stat().st_size <= SIDECAR_MAX_BYTES
    featured = json.loads(featured_path.read_text("utf-8"))
    assert featured.get("schemaVersion") == 1
    assert isinstance(featured.get("keys"), list)
