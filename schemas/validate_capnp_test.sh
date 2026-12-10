#!/usr/bin/env bash
#
# Verifies Cap'n Proto schema compilation without syntax or ordinal errors.

set -euo pipefail

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local capnp_bin="${CAPNP_BIN:-$(command -v capnp || true)}"
  local schema_file="${SCHEMA_FILE:-schemas/schedule_shard.capnp}"

  if [[ -z "${capnp_bin}" ]]; then
    err "capnp binary not found (install capnproto or set CAPNP_BIN)"
    return 1
  fi
  if [[ ! -f "${schema_file}" ]]; then
    err "Schema file not found: ${schema_file}"
    return 1
  fi
  readonly capnp_bin schema_file

  "${capnp_bin}" compile -o - "${schema_file}" > /dev/null
}

main "$@"
