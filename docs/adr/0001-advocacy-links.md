# 0001. Advocacy links: official portal and riders' union

Status: Accepted · Date: 2026-12-10

## TL;DR

- Show both the agency's public-comment portal and a labeled independent
  riders' union link.
- Riders need a direct path from evidence to action, and some agencies offer no
  portal.
- Grades and embeds stay strictly neutral so advocacy never colors scoring.

## Context

- Riders benefit from one-click routing to agency boards and riders' unions.
- WaitGrade's mission is empowering the public to advocate; evidence with no
  next step stalls.

## Decision

- Support `publicCommentUrl`, `riderAdvocacyUrl`, and required
  `riderAdvocacyLabel` in `#FeedConfig`.
- Render links only in the "Use This Evidence" drawers (`ShareEmbedDrawer.tsx`)
  and on `/agency/*` pages.
- Keep grade cards, badges, simulators, and `/embed/*` strictly neutral and
  mathematical.

## Consequences

- Good: every grade has a concrete civic next step.
- Good: explicit independent labels separate agency and advocacy voices.
- Bad: union URLs need curation and can go stale.
- Bad: placement must stay policed so advocacy never leaks into headline grades.

## Links

- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
