import {canonicalLineHref} from '../core/entity-links.js';
import {modePillHtml} from '../design-system/icons.js';
import {type ResolvedServiceLine, StationLineCard} from './StationLineCard.tsx';
import './StationLineGroups.css';

/** Grouped station service lines under a single transit agency and mode. */
export interface StationAgencyGroup {
  readonly operatorSlug: string;
  readonly operator: string;
  readonly modes: ReadonlyArray<{
    readonly mode: string;
    readonly items: readonly ResolvedServiceLine[];
  }>;
}

function compareLexical(a: string, b: string): number {
  return a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'});
}

/**
 * Groups resolved station service lines strictly by Agency → Mode,
 * sorted lexically at the agency, mode, and line levels.
 */
export function groupStationServiceLines(
  lines: readonly ResolvedServiceLine[],
): StationAgencyGroup[] {
  const agencyMap = new Map<
    string,
    {
      operatorSlug: string;
      operator: string;
      modes: Map<string, ResolvedServiceLine[]>;
    }
  >();
  for (const item of lines) {
    const opKey = item.line.operatorSlug.toLowerCase();
    let ag = agencyMap.get(opKey);
    if (!ag) {
      ag = {
        operatorSlug: item.line.operatorSlug,
        operator: item.line.operator,
        modes: new Map(),
      };
      agencyMap.set(opKey, ag);
    }
    const modeKey = item.line.mode.toUpperCase();
    const bucket = ag.modes.get(modeKey) ?? [];
    bucket.push(item);
    ag.modes.set(modeKey, bucket);
  }
  return Array.from(agencyMap.values())
    .sort((a, b) => compareLexical(a.operator, b.operator))
    .map((ag) => ({
      operatorSlug: ag.operatorSlug,
      operator: ag.operator,
      modes: Array.from(ag.modes.entries())
        .sort(([a], [b]) => compareLexical(a, b))
        .map(([mode, items]) => ({
          mode,
          items: [...items].sort(
            (a, b) =>
              compareLexical(a.line.shortName, b.line.shortName) ||
              compareLexical(a.line.longName ?? '', b.line.longName ?? ''),
          ),
        })),
    }));
}

/** Props for rendering agency/mode grouped line accordions on a station page. */
export interface StationLineGroupsProps {
  readonly groups: readonly StationAgencyGroup[];
  readonly stationName: string;
  readonly stationCode?: string;
  readonly stationSlug: string;
  readonly indexedSet: ReadonlySet<string>;
  readonly allServiceLineCount: number;
  readonly selectedLineIds: ReadonlySet<string>;
  readonly query: string;
  readonly openLines: Readonly<Record<string, boolean>>;
  readonly agencyEntityIds?: Readonly<Record<string, string>>;
  readonly lineEntityIds?: Readonly<Record<string, string>>;
  readonly onToggleLine: (lineId: string) => void;
}

/** Renders station service lines grouped by Agency → Mode with canonical links. */
export function StationLineGroups({
  groups,
  stationName,
  stationCode,
  stationSlug,
  indexedSet,
  allServiceLineCount,
  selectedLineIds,
  query,
  openLines,
  agencyEntityIds,
  lineEntityIds,
  onToggleLine,
}: StationLineGroupsProps) {
  return (
    <div class="sb-lines-stack">
      {groups.map((ag) => {
        const opKey = ag.operatorSlug.toLowerCase();
        const agencyId = agencyEntityIds?.[opKey];
        const agencyHref =
          opKey === 'curated'
            ? '/agencies#curated-benchmarks'
            : `/agency/${encodeURIComponent(agencyId ?? ag.operatorSlug)}`;
        return (
          <div key={opKey} class="sb-agency-group">
            <div class="sb-agency-head">
              <a href={agencyHref} class="sb-agency-link">
                {ag.operator} <span aria-hidden="true">→</span>
              </a>
            </div>
            {ag.modes.map(({mode, items}) => (
              <div key={`${opKey}-${mode}`} class="sb-mode-group">
                <div class="sb-mode-head">
                  <span
                    dangerouslySetInnerHTML={{__html: modePillHtml(mode)}}
                  />
                </div>
                <div class="sb-mode-lines">
                  {items.map((item) => {
                    const {line} = item;
                    const isOpen =
                      Boolean(openLines[line.id]) ||
                      allServiceLineCount === 1 ||
                      selectedLineIds.has(line.id) ||
                      query.length > 0;
                    const canCollapse =
                      allServiceLineCount > 1 &&
                      selectedLineIds.size === 0 &&
                      query.length === 0;
                    const resolvedLineId = lineEntityIds?.[line.id];
                    return (
                      <StationLineCard
                        key={line.id}
                        item={item}
                        stationName={stationName}
                        stationCode={stationCode}
                        stationSlug={stationSlug}
                        indexedSet={indexedSet}
                        isOpen={isOpen}
                        canCollapse={canCollapse}
                        lineHref={
                          resolvedLineId
                            ? canonicalLineHref(resolvedLineId)
                            : undefined
                        }
                        onToggleOpen={() => onToggleLine(line.id)}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
