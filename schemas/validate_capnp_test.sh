#!/usr/bin/env bash
set -euo pipefail

CAPNP_BIN="${CAPNP_BIN:?CAPNP_BIN env var missing}"
SCHEMA_FILE="${SCHEMA_FILE:?SCHEMA_FILE env var missing}"
"$CAPNP_BIN" compile -o - "$SCHEMA_FILE" > /dev/null
