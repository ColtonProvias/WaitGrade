#!/usr/bin/env bash
#
# Validates all CUE configuration schemas and foreign-key constraints under ./config.
# Expects CUE_BIN to point to an executable `cue` binary (Bazel sh_test contract).

set -euo pipefail

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local cue_bin="${CUE_BIN:-}"
  if [[ -z "${cue_bin}" ]]; then
    err "CUE_BIN env var missing"
    return 1
  fi
  readonly cue_bin

  "${cue_bin}" vet -c ./config/...
}

main "$@"
