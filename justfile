set shell := ["bash", "-euo", "pipefail", "-c"]

# Default: run fast inner-loop checks (lint-web, lint-py, schemas, unit)
check:
    npm run verify:fast

# Run full workspace verification (or pass --only, --skip, -k, --list)
verify *args:
    npm run verify -- {{args}}

# Run linters, format checks, size caps, license checks, and dup gate
lint:
    npm run lint:all

typecheck:
    npm run typecheck

test:
    npm test

test-rs:
    cargo test --workspace

build:
    npm run build

build-wasm:
    npm run build:wasm

verify-e2e:
    npm run verify:e2e

verify-a11y:
    npm run test:a11y

verify-rendering:
    npm run test:rendering

build-fixtures:
    npm run build:fixtures
