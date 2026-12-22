#!/usr/bin/env bash
#
# Verifies Cap'n Proto schema compilation without syntax or ordinal errors.

set -euo pipefail

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local capnp_bin="${CAPNP_BIN:-$(command -v capnp || true)}"

  if [[ -z "${capnp_bin}" ]]; then
    err "capnp binary not found (install capnproto or set CAPNP_BIN)"
    return 1
  fi
  readonly capnp_bin

  local -a schema_files=()
  if [[ -n "${SCHEMA_FILE:-}" ]]; then
    schema_files=("${SCHEMA_FILE}")
  else
    shopt -s nullglob
    schema_files=(schemas/*.capnp)
    shopt -u nullglob
  fi

  if [[ ${#schema_files[@]} -eq 0 ]]; then
    err "No Cap'n Proto schema files found under schemas/"
    return 1
  fi

  local schema_file
  for schema_file in "${schema_files[@]}"; do
    if [[ ! -f "${schema_file}" ]]; then
      err "Schema file not found: ${schema_file}"
      return 1
    fi
    "${capnp_bin}" compile -o - "${schema_file}" > /dev/null
  done
}

main "$@"
