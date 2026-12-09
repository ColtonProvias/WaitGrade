#!/usr/bin/env bash
#
# Verifies deterministic Cap'n Proto and JSON shard generation for the mini Caltrain fixture.
# Expects GTFS_COMPILER, EXPORTED_CONFIG, MINI_GTFS_ZIP, and TEST_TMPDIR in env.

set -euo pipefail

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local compiler="${GTFS_COMPILER:-}"
  local cfg="${EXPORTED_CONFIG:-}"
  local zip="${MINI_GTFS_ZIP:-}"
  local tmpdir="${TEST_TMPDIR:-}"

  if [[ -z "${compiler}" || -z "${cfg}" || -z "${zip}" || -z "${tmpdir}" ]]; then
    err "GTFS_COMPILER, EXPORTED_CONFIG, MINI_GTFS_ZIP, and TEST_TMPDIR must be set"
    return 1
  fi
  readonly compiler cfg zip tmpdir

  local out1_capnp="${tmpdir}/run1.capnp.bin"
  local out1_json="${tmpdir}/run1.json"
  local out2_capnp="${tmpdir}/run2.capnp.bin"
  local out2_json="${tmpdir}/run2.json"

  "${compiler}" compile-feed \
    --config "${cfg}" \
    --feed-id caltrain \
    --zip "${zip}" \
    --out-capnp "${out1_capnp}" \
    --out-json "${out1_json}"

  "${compiler}" compile-feed \
    --config "${cfg}" \
    --feed-id caltrain \
    --zip "${zip}" \
    --out-capnp "${out2_capnp}" \
    --out-json "${out2_json}"

  test -s "${out1_capnp}"
  test -s "${out1_json}"
  cmp -s "${out1_capnp}" "${out2_capnp}"
  cmp -s "${out1_json}" "${out2_json}"
}

main "$@"
