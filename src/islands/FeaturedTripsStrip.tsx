import {useEffect, useMemo, useState} from 'preact/hooks';
import {shouldCondenseDaily} from '../core/tiers.js';
import type {DisplayGrade} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import type {LookupStationOption} from './client-index.js';
import './FeaturedTripsStrip.css';
import {HERO_EXAMPLES, type LookupTripPair} from './trip-lookup-state.js';

const GROUP_SIZE = 3;
const ROTATE_INTERVAL_MS = 12000;

interface ResolvedFeaturedTrip {
  readonly key: string;
  readonly href: string;
  readonly label: string;
  readonly wdGrade?: DisplayGrade;
  readonly weGrade?: DisplayGrade;
}

/** Props for the centered rotating featured trip strip under the Hero Trip form. */
export interface FeaturedTripsStripProps {
  readonly trips: readonly LookupTripPair[];
  readonly stations: readonly LookupStationOption[];
}

function resolveFeaturedTrips(
  trips: readonly LookupTripPair[],
  stations: readonly LookupStationOption[],
): ResolvedFeaturedTrip[] {
  const bySlug = new Map<string, LookupStationOption>();
  for (const st of stations) {
    bySlug.set(st.slug, st);
  }

  const graded: ResolvedFeaturedTrip[] = [];
  for (const t of trips) {
    if (!t.originName || !t.destName) {
      continue;
    }
    graded.push({
      key: `${t.originSlug}:${t.destSlug}`,
      href: `/trip/${t.originSlug}/${t.destSlug}`,
      label: `${t.originName} → ${t.destName}`,
      wdGrade: t.wdGrade,
      weGrade: t.weGrade,
    });
  }
  if (graded.length > 0) {
    return graded;
  }

  return HERO_EXAMPLES.map((ex) => {
    const orig = bySlug.get(ex.originSlug);
    const dest = bySlug.get(ex.destSlug);
    const origSlug = orig?.slug ?? ex.originSlug;
    const destSlug = dest?.slug ?? ex.destSlug;
    return {
      key: `${origSlug}:${destSlug}`,
      href: `/trip/${origSlug}/${destSlug}`,
      label: ex.label,
      wdGrade: ex.wdGrade,
      weGrade: ex.weGrade,
    };
  });
}

/**
 * Centered strip of 3 periodically rotating featured trip chips with inline micro grade badges.
 * Starts deterministically at slice `0` for SSR/hydration parity and `CLS = 0.000`, pauses on
 * hover/focus, and disables rotation under `prefers-reduced-motion: reduce`.
 */
export function FeaturedTripsStrip({trips, stations}: FeaturedTripsStripProps) {
  const resolved = useMemo(
    () => resolveFeaturedTrips(trips, stations),
    [trips, stations],
  );
  const groupCount = Math.max(1, Math.ceil(resolved.length / GROUP_SIZE));

  const [groupIdx, setGroupIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    if (groupCount <= 1 || paused || reducedMotion) {
      return;
    }
    const timer = window.setInterval(() => {
      setGroupIdx((prev) => (prev + 1) % groupCount);
    }, ROTATE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [groupCount, paused, reducedMotion]);

  const visibleTrips = useMemo(() => {
    if (resolved.length <= GROUP_SIZE) {
      return resolved;
    }
    const safeGroup = groupIdx % groupCount;
    const start = safeGroup * GROUP_SIZE;
    const out: ResolvedFeaturedTrip[] = [];
    for (let i = 0; i < GROUP_SIZE; i += 1) {
      out.push(resolved[(start + i) % resolved.length]);
    }
    return out;
  }, [resolved, groupIdx, groupCount]);

  if (visibleTrips.length === 0) {
    return null;
  }

  return (
    <div
      class="lookup-examples"
      aria-label="Featured trips"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusIn={() => setPaused(true)}
      onFocusOut={() => setPaused(false)}
    >
      <div class="lookup-examples-list">
        {visibleTrips.map((trip) => {
          const badgeHtml =
            trip.wdGrade && trip.weGrade
              ? renderBadgeHtml({
                  wd: trip.wdGrade,
                  we: trip.weGrade,
                  size: 'micro',
                  lockup: 'none',
                  condense: shouldCondenseDaily(trip.wdGrade, trip.weGrade),
                  width: 'slim',
                })
              : null;
          return (
            <a
              key={trip.key}
              href={trip.href}
              class="lookup-example-chip"
              title={trip.label}
            >
              <span class="lookup-example-route">{trip.label}</span>
              {badgeHtml && (
                <span
                  class="lookup-example-badge"
                  dangerouslySetInnerHTML={{__html: badgeHtml}}
                />
              )}
            </a>
          );
        })}
      </div>
    </div>
  );
}
