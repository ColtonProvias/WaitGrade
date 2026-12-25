set shell := ["bash", "-euo", "pipefail", "-c"]

# Default: run lint, typecheck, and unit tests
check: lint typecheck test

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

verify-visual:
    npm run test:visual

pull-fixtures:
    npm run pull:fixtures
