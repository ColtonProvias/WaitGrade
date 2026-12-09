#!/usr/bin/env bash
#
# Verifies Cap'n Proto schema compilation without syntax or ordinal errors.
# Expects CAPNP_BIN and SCHEMA_FILE to be provided by the Bazel test harness.

set -euo pipefail

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local capnp_bin="${CAPNP_BIN:-}"
  local schema_file="${SCHEMA_FILE:-}"

  if [[ -z "${capnp_bin}" || -z "${schema_file}" ]]; then
    err "CAPNP_BIN and SCHEMA_FILE must be set"
    return 1
  fi
  readonly capnp_bin schema_file

  "${capnp_bin}" compile -o - "${schema_file}" > /dev/null
}

main "$@"
