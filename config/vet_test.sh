#!/usr/bin/env bash
#
# Validates all CUE configuration schemas, foreign-key constraints, and the
# human-authored metro/agency entity registry under ./config.

set -euo pipefail

err() {
  echo "[$(basename "$0")] error: $*" >&2
}

main() {
  local cue_bin="${CUE_BIN:-$(command -v cue || true)}"
  if [[ -z "${cue_bin}" && -x "${HOME}/.local/bin/cue" ]]; then
    cue_bin="${HOME}/.local/bin/cue"
  fi
  if [[ -z "${cue_bin}" ]]; then
    err "cue binary not found (install cue or set CUE_BIN)"
    return 1
  fi
  readonly cue_bin

  "${cue_bin}" vet -c ./config/...
}

main "$@"
