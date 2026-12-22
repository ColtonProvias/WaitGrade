import type {SiteIndex} from '../src/core/types.js';

export function assertDefined<T>(
  val: T | null | undefined,
  label = 'value',
): T {
  if (val === null || val === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return val;
}

export function requireStation(
  index: SiteIndex,
  slug: string,
): SiteIndex['stations'][number] {
  const lower = slug.toLowerCase();
  return assertDefined(
    index.stations.find(
      (s) =>
        s.slug === slug ||
        s.code.toLowerCase() === lower ||
        s.aliases?.includes(slug),
    ),
    `station ${slug}`,
  );
}

export function requireFeedStop(
  station: SiteIndex['stations'][number],
  feedId: string,
): string | string[] {
  return assertDefined(
    station.feedStops?.[feedId],
    `${station.slug}.feedStops.${feedId}`,
  );
}
