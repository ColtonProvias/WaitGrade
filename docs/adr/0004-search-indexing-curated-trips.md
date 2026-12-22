# 0004. Search indexing limited to curated featured trips

Status: Accepted · Date: 2026-12-10

## TL;DR

- In `/sitemap.xml`, index only curated `featuredTrips` plus static, location,
  agency, line, and hub station pages.
- Every other dynamic `/trip/*` pair emits `noindex, follow`.
- Long-tail trip pages do not receive direct search-engine indexing.

## Context

- Disallowing `/trip/` entirely blocks discovery of curated high-value routes.
- Exposing millions of dynamic origin-destination pairs creates thin, duplicate
  search content.

## Decision

- Allow `/trip/` crawling in `public/robots.txt` and limit `/sitemap.xml` to the
  curated set and hub routes.
- Emit `noindex, follow` on non-featured `/trip/*` pages.
- Align opaque UUID routes from
  [ADR 0010](0010-two-layer-transit-id-architecture.md) with this curated
  indexing policy; individual local bus stops remain `noindex` once bus feeds
  enable.

## Consequences

- Good: crawl budget focuses on high-value hub and curated route pages.
- Good: links from dynamic trip pages still flow to hubs.
- Bad: `featuredTrips` requires ongoing curation.
- Bad: niche trip queries will not land directly on a trip page.

## Links

- [ADR 0010](0010-two-layer-transit-id-architecture.md)
