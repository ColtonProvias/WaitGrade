#!/usr/bin/env bash
set -euo pipefail

CUE_BIN="${CUE_BIN:?CUE_BIN env var missing}"
"$CUE_BIN" vet -c ./config/...
