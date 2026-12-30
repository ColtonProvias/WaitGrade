#!/usr/bin/env bash
#
# Verifies deterministic Cap'n Proto v2 shard compilation on tests/fixtures/mini_gtfs.zip.

set -euo pipefail

OWNED_TMPDIR=""

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local compiler="${GTFS_COMPILER:-${WAITGRADE_GTFS_COMPILER:-}}"
  if [[ -z "${compiler}" ]]; then
    if [[ -x "target/release-cli/gtfs-compiler" ]]; then
      compiler="target/release-cli/gtfs-compiler"
    elif [[ -x "target/release/gtfs-compiler" ]]; then
      compiler="target/release/gtfs-compiler"
    elif [[ -x "target/debug/gtfs-compiler" ]]; then
      compiler="target/debug/gtfs-compiler"
    else
      err "gtfs-compiler binary not found (build with cargo or set GTFS_COMPILER)"
      return 1
    fi
  fi

  local zip="${MINI_GTFS_ZIP:-tests/fixtures/mini_gtfs.zip}"
  if [[ ! -f "${zip}" ]]; then
    err "Mini GTFS zip not found: ${zip}"
    return 1
  fi

  local tmpdir="${TEST_TMPDIR:-}"
  if [[ -z "${tmpdir}" ]]; then
    OWNED_TMPDIR="$(mktemp -d)"
    tmpdir="${OWNED_TMPDIR}"
    trap 'rm -rf "${OWNED_TMPDIR}"' EXIT
  fi

  local cfg="${EXPORTED_CONFIG:-}"
  if [[ -z "${cfg}" ]]; then
    local cue_bin="${CUE_BIN:-$(command -v cue || true)}"
    if [[ -z "${cue_bin}" && -x "${HOME}/.local/bin/cue" ]]; then
      cue_bin="${HOME}/.local/bin/cue"
    fi
    if [[ -z "${cue_bin}" ]]; then
      err "cue binary not found to export config (install cue or set EXPORTED_CONFIG)"
      return 1
    fi
    cfg="${tmpdir}/exported-config.json"
    "${cue_bin}" export ./config -e exportedConfig --out json > "${cfg}"
  fi
  readonly compiler zip tmpdir cfg

  local out1_capnp="${tmpdir}/run1.schedule.capnp.bin"
  local out2_capnp="${tmpdir}/run2.schedule.capnp.bin"
  local reg_bin="${tmpdir}/registry.capnp.bin"

  "${compiler}" compile-feed \
    --config "${cfg}" \
    --feed-id caltrain \
    --zip "${zip}" \
    --registry-bin "${reg_bin}" \
    --update-registry \
    --out-capnp "${out1_capnp}"

  "${compiler}" compile-feed \
    --config "${cfg}" \
    --feed-id caltrain \
    --zip "${zip}" \
    --registry-bin "${reg_bin}" \
    --out-capnp "${out2_capnp}"

  test -s "${out1_capnp}"
  test -s "${reg_bin}"
  cmp -s "${out1_capnp}" "${out2_capnp}"
  "${compiler}" check-shard-version "${out1_capnp}"
  "${compiler}" inspect-registry --registry-bin "${reg_bin}" > /dev/null
}

main "$@"
