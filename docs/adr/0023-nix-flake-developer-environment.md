# 0023. Nix Flake Developer Environment

- **Status:** Accepted
- **Date:** 2026-12-30

TL;DR:

- Add a Nix flake that owns the system toolchain for local dev and CI.
- JS dependencies stay npm-managed; `rust-toolchain.toml` stays canonical.
- Contributor paths: Nix + direnv (primary), Dev Container, WSL2.

## Context

- System tool versions are pinned in roughly five places today.
- [rust-toolchain.toml](../../rust-toolchain.toml): Rust 1.100.0,
  `wasm32-unknown-unknown`, and rustfmt/clippy components.
- `setup-cue-capnp`: CUE 0.18.0 via tarball with a pinned SHA-256.
- [setup-rust](../../.github/actions/setup-rust/action.yml): default
  toolchain 1.100.0 for CI.
- [setup-playwright](../../.github/actions/setup-playwright/action.yml):
  Python `playwright` 1.66.1.
- `run-actionlint`: actionlint 1.7.12 with a pinned SHA-256.
- [ci.yml](../../.github/workflows/ci.yml) ruff steps pin ruff 0.17.8.
- [AGENTS.md](../../AGENTS.md) restates these versions in prose.
- `capnp` is installed via `apt` and is not pinned anywhere.
- New-contributor setup friction: `capnp`, CUE, ruff, `cargo-deny`,
  `cargo-machete`, a Python venv, plus npm and Playwright browsers.

## Decision

- [flake.nix](../../nix/flake.nix) and [flake.lock](../../nix/flake.lock)
  own the system toolchain.
- Rust comes from nixpkgs `rustup`, which reads
  [rust-toolchain.toml](../../rust-toolchain.toml) as the single source of
  truth rather than duplicating the version in the flake.
- `flake.lock` is the version pin; tools follow nixpkgs unless an override
  is justified inline.
- Dependabot updates flake inputs (`nix` ecosystem) and the Dev Container
  feature (`devcontainers` ecosystem); nixpkgs tracks `nixpkgs-unstable` and
  Dependabot advances it weekly.
- Node.js from nixpkgs `nodejs`; `flake.lock` defines the exact version. CI
  mirrors the Node major in `setup-node-deps`, guarded by a parity check in
  the lint job.
- CUE from nixpkgs, removing the tarball + SHA-256 dance from CI.
- `capnp` from nixpkgs, removing the unpinned `apt` install.
- ruff, `cargo-deny`, and `cargo-machete` from nixpkgs.
- Python from nixpkgs `python3` with a pip venv for `playwright==1.66.1`.
- `just`, actionlint, `git`, and `jq` from nixpkgs.
- Temporary: flake lives in `nix/` and is used as `path:./nix` until a Nix
  release includes NixOS/nix#16997 (sha256 repo support); then move it to
  the root and use rust-overlay.
- npm and [package-lock.json](../../package-lock.json) remain the source of
  truth for JS dependencies.
- Playwright browsers and workerd stay npm-managed; Nix does not package
  them.

## CI

- A `setup-nix` composite action installs Nix with flakes, caches the Nix
  store via `nix-community/cache-nix-action`, and pre-builds the shell.
- Flake tools run through `nix develop path:./nix -c`: CUE, Cap'n Proto,
  ruff, `cargo-deny`, `cargo-machete`, and actionlint.
- Rust stays on `setup-rust` with the toolchain channel read from
  `rust-toolchain.toml`; Node + npm stay on `setup-node-deps` for jobs that
  run `npm ci` (others take Node from the flake devshell); Playwright
  stays on `setup-playwright`.
- A parity check in the lint job asserts the devshell's Node major (via the
  flake) matches the `setup-node-deps` pin; a lock bump that changes the
  major fails CI until the mirror is bumped deliberately.
- Existing Actions security rules still apply: 40-char SHA-pinned `uses:`,
  `permissions: { contents: read }`, and `${{ ... }}` bound via `env:`.

## Contributor paths

- Nix + direnv: the main path, via `nix develop path:./nix` or `direnv allow`.
- Dev Container: zero-install path, also used by GitHub Codespaces.
- WSL2: the supported path for Windows contributors.

## Consequences

- Single source of truth for system tool versions.
- Versions drift only with flake.lock updates.
- CI needs a Nix cache to stay fast.
- Prebuilt npm binaries (Playwright, workerd) may need non-NixOS libraries
  on NixOS; set `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS` as needed.

## Alternatives considered

- mise: rejected — less reproducible and no single lock for all tools.
- Dev-Container-only: rejected — no local path without Docker.
