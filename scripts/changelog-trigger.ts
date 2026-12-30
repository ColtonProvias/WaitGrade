import type {ChangelogTrigger, RegionId} from '../src/core/types.js';
import type {FeedStateFile} from './feed-state.js';

/** Inputs consumed by {@link detectChangelogTrigger}. */
export interface DetectTriggerInput {
  explicitTrigger?: ChangelogTrigger;
  feedIds?: readonly string[];
  region?: RegionId;
  prevFeedState?: FeedStateFile;
  nextFeedState?: FeedStateFile;
  prevFeedDates?: Readonly<
    Record<string, {weekday: string; saturday: string; sunday: string}>
  >;
  nextFeedDates?: Readonly<
    Record<string, {weekday: string; saturday: string; sunday: string}>
  >;
  prevSpecVersion?: string;
  nextSpecVersion?: string;
  prevCompilerSha256?: string;
  nextCompilerSha256?: string;
  prevRegionConfigSha256?: Readonly<Record<string, string>>;
  nextRegionConfigSha256?: Readonly<Record<string, string>>;
  /** Retained for call-site compatibility; no longer drives global attribution. */
  prevConfigSha256?: string;
  /** Retained for call-site compatibility; no longer drives global attribution. */
  nextConfigSha256?: string;
  /** Retained for call-site compatibility; no longer drives engine attribution. */
  prevGitSha?: string;
  /** Retained for call-site compatibility; no longer drives engine attribution. */
  gitSha?: string;
}

/**
 * Attributes an observed snapshot change to a scoring-spec bump, upstream GTFS refresh,
 * feed or regional config edit, or compiler/scoring source change without letting whole-repo
 * commits or unrelated global config edits produce false attributions.
 */
export function detectChangelogTrigger(
  input: DetectTriggerInput,
): ChangelogTrigger {
  if (input.explicitTrigger) {
    return input.explicitTrigger;
  }

  const prevSpec = input.prevSpecVersion ?? input.prevFeedState?.specVersion;
  const nextSpec = input.nextSpecVersion ?? input.nextFeedState?.specVersion;
  if (prevSpec && nextSpec && prevSpec !== nextSpec) {
    return 'spec-update';
  }

  const rawFeeds = input.feedIds ?? [];
  const targetFeeds = rawFeeds.filter((f) => f !== 'curated');
  const prevFeeds = input.prevFeedState?.feeds ?? {};
  const nextFeeds = input.nextFeedState?.feeds ?? {};

  const prevRegionMap =
    input.prevRegionConfigSha256 ?? input.prevFeedState?.regionConfigSha256;
  const nextRegionMap =
    input.nextRegionConfigSha256 ?? input.nextFeedState?.regionConfigSha256;
  const regionConfigChanged = Boolean(
    input.region &&
    prevRegionMap &&
    nextRegionMap &&
    Object.hasOwn(prevRegionMap, input.region) &&
    Object.hasOwn(nextRegionMap, input.region) &&
    prevRegionMap[input.region] !== nextRegionMap[input.region],
  );

  const prevCompSha =
    input.prevCompilerSha256 ?? input.prevFeedState?.compilerSha256;
  const nextCompSha =
    input.nextCompilerSha256 ?? input.nextFeedState?.compilerSha256;
  const compilerChanged = Boolean(
    prevCompSha && nextCompSha && prevCompSha !== nextCompSha,
  );

  if (rawFeeds.length > 0 && targetFeeds.length === 0) {
    if (regionConfigChanged) {
      return 'config-update';
    }
    if (compilerChanged) {
      return 'compiler-update';
    }
    return 'config-update';
  }

  const candidateFeeds =
    targetFeeds.length > 0
      ? targetFeeds
      : Array.from(
          new Set([...Object.keys(prevFeeds), ...Object.keys(nextFeeds)]),
        );

  let anyFeedUpstreamChanged = false;
  let anyFeedConfigChanged = false;

  for (const feedId of candidateFeeds) {
    const prevEntry = Object.hasOwn(prevFeeds, feedId)
      ? prevFeeds[feedId]
      : undefined;
    const nextEntry = Object.hasOwn(nextFeeds, feedId)
      ? nextFeeds[feedId]
      : undefined;
    if (
      prevEntry?.zipSha256 &&
      nextEntry?.zipSha256 &&
      prevEntry.zipSha256 !== nextEntry.zipSha256
    ) {
      anyFeedUpstreamChanged = true;
    }
    const prevDates =
      input.prevFeedDates && Object.hasOwn(input.prevFeedDates, feedId)
        ? input.prevFeedDates[feedId]
        : undefined;
    const nextDates =
      input.nextFeedDates && Object.hasOwn(input.nextFeedDates, feedId)
        ? input.nextFeedDates[feedId]
        : undefined;
    if (
      prevDates &&
      nextDates &&
      (prevDates.weekday !== nextDates.weekday ||
        prevDates.saturday !== nextDates.saturday ||
        prevDates.sunday !== nextDates.sunday)
    ) {
      anyFeedUpstreamChanged = true;
    }
    if (
      prevEntry?.configSha256 &&
      nextEntry?.configSha256 &&
      prevEntry.configSha256 !== nextEntry.configSha256
    ) {
      anyFeedConfigChanged = true;
    }
  }

  if (anyFeedUpstreamChanged) {
    return 'gtfs-refresh';
  }
  if (anyFeedConfigChanged || regionConfigChanged) {
    return 'config-update';
  }
  if (compilerChanged) {
    return 'compiler-update';
  }
  return 'gtfs-refresh';
}
