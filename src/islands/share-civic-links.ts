import {isSafeHttpsUrl} from '../core/civic.js';
import type {CivicSubmissionLink} from '../core/types.js';

/** Filters and trims civic public-comment and advocacy links to valid HTTPS URLs. */
export function normalizeCivicLinks(
  civicLinks: readonly CivicSubmissionLink[] | undefined,
): CivicSubmissionLink[] {
  if (!civicLinks || civicLinks.length === 0) {
    return [];
  }
  const out: CivicSubmissionLink[] = [];
  for (const l of civicLinks) {
    const officialUrl = isSafeHttpsUrl(l.publicCommentUrl)
      ? l.publicCommentUrl.trim()
      : undefined;
    const officialLabel = l.publicCommentLabel?.trim();
    const advocacyLabel = l.riderAdvocacyLabel?.trim();
    const advocacyUrl =
      advocacyLabel && isSafeHttpsUrl(l.riderAdvocacyUrl)
        ? l.riderAdvocacyUrl.trim()
        : undefined;
    if (!officialUrl && !advocacyUrl) {
      continue;
    }
    out.push({
      feedId: l.feedId,
      agencyName: l.agencyName.trim() || l.feedId,
      ...(officialUrl
        ? {
            publicCommentUrl: officialUrl,
            ...(officialLabel ? {publicCommentLabel: officialLabel} : {}),
          }
        : {}),
      ...(advocacyUrl && advocacyLabel
        ? {
            riderAdvocacyUrl: advocacyUrl,
            riderAdvocacyLabel: advocacyLabel,
          }
        : {}),
    });
  }
  return out;
}
