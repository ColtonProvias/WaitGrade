export interface FeedStateEntry {
  etag?: string;
  lastModified?: string;
  zipSha256: string;
  bytes: number;
  checkedAt: string;
  updatedAt: string;
}

export interface FeedStateFile {
  specVersion: '0.3' | '0.2' | '0.1';
  feeds: Record<string, FeedStateEntry>;
}

export type FeedRefreshDecision =
  'unchanged-304' | 'unchanged-hash' | 'compile';

export interface FeedRefreshDecisionInput {
  status: number;
  prevEntry?: FeedStateEntry;
  newZipSha256?: string;
  hasExistingShard: boolean;
}

export function buildConditionalHeaders(
  prev: FeedStateEntry | undefined,
  hasExistingArtifact: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'WaitGrade-GTFS-Refresh/0.3 (+https://waitgrade.org)',
  };
  if (hasExistingArtifact && prev) {
    if (prev.etag) {
      headers['If-None-Match'] = prev.etag;
    }
    if (prev.lastModified) {
      headers['If-Modified-Since'] = prev.lastModified;
    }
  }
  return headers;
}

export function decideFeedRefreshAction(
  input: FeedRefreshDecisionInput,
): FeedRefreshDecision {
  if (!input.hasExistingShard) {
    return 'compile';
  }
  if (input.status === 304) {
    return 'unchanged-304';
  }
  if (
    input.prevEntry &&
    input.newZipSha256 &&
    input.prevEntry.zipSha256 === input.newZipSha256
  ) {
    return 'unchanged-hash';
  }
  return 'compile';
}

export function parseFeedStateJson(raw: string): FeedStateFile {
  const parsed = JSON.parse(raw) as Partial<FeedStateFile>;
  if (!parsed || typeof parsed.feeds !== 'object' || parsed.feeds === null) {
    return {specVersion: '0.3', feeds: {}};
  }
  const specVersion =
    parsed.specVersion === '0.1' ||
    parsed.specVersion === '0.2' ||
    parsed.specVersion === '0.3'
      ? parsed.specVersion
      : '0.3';
  return {
    specVersion,
    feeds: parsed.feeds,
  };
}

export function serializeFeedStateJson(state: FeedStateFile): string {
  const sortedFeeds: Record<string, FeedStateEntry> = {};
  for (const key of Object.keys(state.feeds).sort()) {
    sortedFeeds[key] = state.feeds[key];
  }
  const canonical: FeedStateFile = {
    specVersion: '0.3',
    feeds: sortedFeeds,
  };
  return `${JSON.stringify(canonical, null, 2)}\n`;
}
