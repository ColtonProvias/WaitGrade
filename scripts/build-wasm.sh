#!/usr/bin/env bash
#
# Builds the waitgrade-wasm crate for wasm32-unknown-unknown and copies the
# binary to src/core/wasm/waitgrade_wasm.wasm, remapping local paths out of
# the binary so builds match across machines.

set -euo pipefail

main() {
  local repo_root cargo_home rustup_home
  repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  cargo_home="${CARGO_HOME:-${HOME}/.cargo}"
  rustup_home="${RUSTUP_HOME:-${HOME}/.rustup}"

  local -a remaps=(
    "--remap-path-prefix=${HOME}=/home"
    "--remap-path-prefix=${cargo_home}=/cargo"
    "--remap-path-prefix=${rustup_home}=/rustup"
    "--remap-path-prefix=${repo_root}=/src"
  )
  export RUSTFLAGS="${remaps[*]} ${RUSTFLAGS:-}"

  cargo build --release --target wasm32-unknown-unknown -p waitgrade-wasm \
    --manifest-path "${repo_root}/Cargo.toml"
  mkdir -p "${repo_root}/src/core/wasm"
  cp "${repo_root}/target/wasm32-unknown-unknown/release/waitgrade_wasm.wasm" \
    "${repo_root}/src/core/wasm/waitgrade_wasm.wasm"
}

main "$@"
