import {rankGradeWithDash} from '../core/scorecard.js';
import {isWeekendCliff} from '../core/tiers.js';
import type {AgencyLineSummary} from '../core/types.js';
import {isBulletShortName} from '../design-system/service-lines.js';

/** Display badge describing a notable line-level frequency or equity flag. */
export interface AgencyLineFlag {
  readonly tone: 'cliff' | 'spread' | 'partweek';
  readonly text: string;
}

/** Formats the combined short and long display title for an agency line row. */
export function lineDisplayTitle(line: AgencyLineSummary): string {
  const short = line.shortName.trim();
  const long = line.longName?.trim();
  if (!long || long.toLowerCase() === short.toLowerCase()) {
    return short;
  }
  if (isBulletShortName(short) || short.length <= 4) {
    return long;
  }
  return `${short} · ${long}`;
}

/** Derives rider-facing cliff, equity-spread, and part-week flags for one line. */
export function buildLineFlags(line: AgencyLineSummary): AgencyLineFlag[] {
  const flags: AgencyLineFlag[] = [];

  if (line.isWeekendCliff) {
    const hubsCliff = isWeekendCliff(line.hubsWdGrade, line.hubsWeGrade);
    flags.push({
      tone: 'cliff',
      text: hubsCliff
        ? `Weekend Cliff · ${line.hubsWdGrade}→${line.hubsWeGrade}`
        : `Weekend Cliff · Floor ${line.floorWdGrade}→${line.floorWeGrade}`,
    });
  }
  if (line.equitySpread >= 2) {
    const wdGap =
      rankGradeWithDash(line.hubsWdGrade) -
      rankGradeWithDash(line.floorWdGrade);
    const weGap =
      rankGradeWithDash(line.hubsWeGrade) -
      rankGradeWithDash(line.floorWeGrade);
    flags.push({
      tone: 'spread',
      text:
        wdGap >= weGap
          ? `Equity Spread · ${line.hubsWdGrade}→${line.floorWdGrade}`
          : `Weekend Spread · ${line.hubsWeGrade}→${line.floorWeGrade}`,
    });
  }
  if (line.isPartWeek) {
    flags.push({
      tone: 'partweek',
      text:
        line.hubsWdGrade === '—' && line.hubsWeGrade !== '—'
          ? 'Weekends only'
          : line.hubsWeGrade === '—' || line.floorWeGrade === '—'
            ? 'No Weekend service'
            : `Part-week (${line.partWeekStopCount})`,
    });
  }
  return flags;
}
