#!/usr/bin/env bash
set -euo pipefail

COMPILER="${GTFS_COMPILER:?GTFS_COMPILER missing}"
CFG="${EXPORTED_CONFIG:?EXPORTED_CONFIG missing}"
ZIP="${MINI_GTFS_ZIP:?MINI_GTFS_ZIP missing}"

OUT1_CAPNP="$TEST_TMPDIR/run1.capnp.bin"
OUT1_JSON="$TEST_TMPDIR/run1.json"
OUT2_CAPNP="$TEST_TMPDIR/run2.capnp.bin"
OUT2_JSON="$TEST_TMPDIR/run2.json"

"$COMPILER" compile-feed \
  --config "$CFG" \
  --feed-id caltrain \
  --zip "$ZIP" \
  --out-capnp "$OUT1_CAPNP" \
  --out-json "$OUT1_JSON"

"$COMPILER" compile-feed \
  --config "$CFG" \
  --feed-id caltrain \
  --zip "$ZIP" \
  --out-capnp "$OUT2_CAPNP" \
  --out-json "$OUT2_JSON"

test -s "$OUT1_CAPNP"
test -s "$OUT1_JSON"
cmp -s "$OUT1_CAPNP" "$OUT2_CAPNP"
cmp -s "$OUT1_JSON" "$OUT2_JSON"
