# WaitGrade Agent Rules

The global doc-hygiene rules (`~/.gemini/config/GEMINI.md`) apply here.
This file only names the WaitGrade doc homes and the authoritative sources.

## Doc root

- Planning docs live in Drive and agent artifacts, never in this repo.
- Drive folder: [WaitGrade](https://drive.google.com/drive/folders/19uFn2LM2soNFP5dZr5PutihcysvOg5cp)
  - `PRD/`, `Design/`, `Decisions/` (ADRs `NNNN-<title>`),
    `Plans/` (`YYYY-MM-DD-<topic>`)
  - North Star: the "WaitGrade — Vision, Mission & Strategy" doc
- Do not add plans, PRDs, or ADRs under `docs/`. The existing
  `docs/transit_frequency_spec_v0.1.md` and `docs/architecture_design_v1.md`
  stay as code-adjacent references.

## Authoritative sources

- Locked decisions: the ADRs in `Decisions/`. To change one, write a
  superseding ADR; never edit an old one.
- Memory: `base/preferences.md`, `projects/waitgrade.md` (index),
  `topics/transit-frequency-research.md`.
- Link to these sources; never copy their contents.

## Before editing code

- Inspect the codebase first: `rg` the symbols and run the relevant linters.
- Full checks: `npm run lint:all`, `npm run typecheck`, `npm test`,
  `cargo test --workspace`, `npm run build`, `npm run verify:e2e`.
- Use `npm run test:visual:update:all` for copy/token changes (`< 0.2%` pixel diffs are skipped by bare `--update-snapshots`).
- Keep public code, commits, and PR text neutral (avoid internal shorthand); clean up local `wrangler dev` process groups on exit.
- Keep internal operational, pricing, or implementation details (dollar amounts, runtime/compute internals, raw query params) out of user-facing UI, code, commits, and PRs; run UX/cold-start reviews in fresh, isolated contexts (never forked) judging rendered pages strictly as end-user personas, not developers or mockup diffs.
- Run slow gates (`cargo test --workspace`, `npm run verify:e2e`) standalone
  instead of chaining into a 10m timeout; check stray processes with
  `pgrep -fa '(^|/)(wrangler|workerd)\b'`.
- Remember `tests/e2e/verify_site.py` validates compiled `public/data/v1`
  (not `tests/visual/fixtures.ts`), and inspect `git diff --name-only`
  after `npm run test:visual:update:all` to revert unrelated subpixel drift.
