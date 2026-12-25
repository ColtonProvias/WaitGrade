import type {CivicSubmissionLink, FeedMetaEntry} from './types.js';

/** Canonical neutral interpretation boundary appended across quotes, briefs, and docs. */
export const INTERPRETATION_BOUNDARY_SENTENCE =
  'WaitGrade measures scheduled frequency convenience for riders—not ridership demand or route viability; low grades highlight underserved timetables, and eliminating service drops a corridor to — (below F).';

/** Returns `true` when `raw` is a syntactically valid `https://` URL without control/space characters. */
export function isSafeHttpsUrl(raw: string | null | undefined): raw is string {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return false;
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return false;
    }
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Resolves validated official agency public-comment and independent advocacy links
 * from `feedMeta`, deduplicated across feed IDs and strictly gated to `https://` URLs.
 */
export function extractCivicLinksFromFeedMeta(
  feedIds: readonly string[] | undefined,
  feedMeta:
    | Readonly<Record<string, Partial<FeedMetaEntry> & {readonly name: string}>>
    | undefined,
  fallbackOperators?: readonly string[],
): CivicSubmissionLink[] {
  if (!feedMeta) {
    return [];
  }

  const candidateIds: string[] = [];
  if (feedIds && feedIds.length > 0) {
    for (const id of feedIds) {
      if (id in feedMeta && !candidateIds.includes(id)) {
        candidateIds.push(id);
      }
    }
  } else if (fallbackOperators && fallbackOperators.length > 0) {
    const wanted = new Set(
      fallbackOperators.map((op) => op.trim().toLowerCase()).filter(Boolean),
    );
    for (const [id, entry] of Object.entries(feedMeta)) {
      const nameLow = entry.name.trim().toLowerCase();
      const agencyLow = (entry.agencyName ?? '').trim().toLowerCase();
      if (wanted.has(nameLow) || (agencyLow && wanted.has(agencyLow))) {
        candidateIds.push(id);
      }
    }
  }

  const out: CivicSubmissionLink[] = [];
  const seenPairs = new Set<string>();

  for (const feedId of candidateIds) {
    const meta = feedMeta[feedId];
    if (!meta) {
      continue;
    }
    const commentUrl = isSafeHttpsUrl(meta.publicCommentUrl)
      ? meta.publicCommentUrl.trim()
      : undefined;
    const commentLabel = meta.publicCommentLabel?.trim();
    const advocacyUrl = isSafeHttpsUrl(meta.riderAdvocacyUrl)
      ? meta.riderAdvocacyUrl.trim()
      : undefined;
    const advocacyLabel = meta.riderAdvocacyLabel?.trim();

    const hasOfficial = Boolean(commentUrl);
    const hasAdvocacy = Boolean(advocacyUrl && advocacyLabel);
    if (!hasOfficial && !hasAdvocacy) {
      continue;
    }

    const dedupeKey = `${commentUrl ?? ''}|${hasAdvocacy ? advocacyUrl : ''}`;
    if (seenPairs.has(dedupeKey)) {
      continue;
    }
    seenPairs.add(dedupeKey);

    out.push({
      feedId,
      agencyName: meta.agencyName?.trim() || meta.name,
      ...(hasOfficial && commentUrl
        ? {
            publicCommentUrl: commentUrl,
            ...(commentLabel ? {publicCommentLabel: commentLabel} : {}),
          }
        : {}),
      ...(hasAdvocacy && advocacyUrl && advocacyLabel
        ? {
            riderAdvocacyUrl: advocacyUrl,
            riderAdvocacyLabel: advocacyLabel,
          }
        : {}),
    });
  }

  return out;
}

/** Merges agency/meta/client feed metadata into a single-feed `FeedMetaEntry` map for civic link lookup. */
export function buildSingleFeedCivicMeta(opts: {
  feedId: string;
  name: string;
  agencyName: string;
  dates: FeedMetaEntry['dates'];
  region: FeedMetaEntry['region'];
  mode: FeedMetaEntry['mode'];
  fallbackStopCount: number;
  feedMetaEntry?: Partial<FeedMetaEntry>;
  clientFeedMeta?: Partial<FeedMetaEntry>;
  feedEntry?: {
    name?: string;
    agencyName?: string;
    repDates?: FeedMetaEntry['dates'];
    stopCount?: number;
    tripCount?: number;
    region?: FeedMetaEntry['region'];
    modes?: ReadonlyArray<FeedMetaEntry['mode']>;
    publicCommentUrl?: string;
    publicCommentLabel?: string;
    riderAdvocacyUrl?: string;
    riderAdvocacyLabel?: string;
  };
}): Record<string, FeedMetaEntry> {
  const {feedMetaEntry, clientFeedMeta, feedEntry} = opts;
  return {
    [opts.feedId]: {
      name:
        feedMetaEntry?.name ??
        clientFeedMeta?.name ??
        feedEntry?.name ??
        opts.name,
      agencyName:
        feedMetaEntry?.agencyName ??
        clientFeedMeta?.agencyName ??
        feedEntry?.agencyName ??
        opts.agencyName,
      dates:
        feedMetaEntry?.dates ??
        clientFeedMeta?.dates ??
        feedEntry?.repDates ??
        opts.dates,
      stopCount:
        feedMetaEntry?.stopCount ??
        clientFeedMeta?.stopCount ??
        feedEntry?.stopCount ??
        opts.fallbackStopCount,
      tripCount:
        feedMetaEntry?.tripCount ??
        clientFeedMeta?.tripCount ??
        feedEntry?.tripCount ??
        0,
      region:
        feedMetaEntry?.region ??
        clientFeedMeta?.region ??
        feedEntry?.region ??
        opts.region,
      mode:
        feedMetaEntry?.mode ??
        clientFeedMeta?.mode ??
        feedEntry?.modes?.[0] ??
        opts.mode,
      publicCommentUrl:
        feedEntry?.publicCommentUrl ??
        clientFeedMeta?.publicCommentUrl ??
        feedMetaEntry?.publicCommentUrl,
      publicCommentLabel:
        feedEntry?.publicCommentLabel ??
        clientFeedMeta?.publicCommentLabel ??
        feedMetaEntry?.publicCommentLabel,
      riderAdvocacyUrl:
        feedEntry?.riderAdvocacyUrl ??
        clientFeedMeta?.riderAdvocacyUrl ??
        feedMetaEntry?.riderAdvocacyUrl,
      riderAdvocacyLabel:
        feedEntry?.riderAdvocacyLabel ??
        clientFeedMeta?.riderAdvocacyLabel ??
        feedMetaEntry?.riderAdvocacyLabel,
    },
  };
}
