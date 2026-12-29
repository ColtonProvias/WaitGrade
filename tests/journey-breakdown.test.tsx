import {renderToString} from 'preact-render-to-string';
import {describe, expect, it} from 'vitest';
import type {JourneyTransfer} from '../src/core/transfer-types.js';
import type {
  DisplayGrade,
  ServiceTierEvaluation,
  TransferSummary,
  TripSnapshot,
} from '../src/core/types.js';
import {
  JourneyBreakdown,
  resolveTransferBadgeLabel,
  resolveWalkBadgeLabel,
} from '../src/islands/JourneyBreakdown.tsx';

function makeDay(
  hEff: number | null,
  directKept: number,
  transferKept: number,
) {
  return {
    countRaw: directKept + transferKept,
    countActive: directKept + transferKept,
    tFastMin: 30,
    wMin: 1050,
    mMin: 390,
    hEff,
    sumSqMin2: hEff === null ? null : hEff * 1050,
    grade: 'C' as const,
    displayGrade: 'C' as DisplayGrade,
    is247: false,
    maxRawGapMin: 360,
    excisedWindow: [60, 450] as [number, number],
    departuresMod1440: [],
    minDurMin: 30,
    medianDurMin: 35,
    directKept,
    transferKept,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function makeTrip(opts: {
  transferSummary?: TransferSummary;
  directGrade?: DisplayGrade;
  directHEff?: number | null;
}): TripSnapshot {
  const directGrade = opts.directGrade ?? 'F';
  const directHEff = opts.directHEff ?? null;
  const summary = {
    weekdayGrade: 'B' as DisplayGrade,
    weekdayHEff: 18,
    weekendGrade: 'C' as DisplayGrade,
    weekendHEff: 30,
    directWeekdayGrade: directGrade,
    directWeekdayHEff: directHEff,
    directWeekendGrade: directGrade,
    directWeekendHEff: directHEff,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: false,
  };
  const combined: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'Combined',
    tagline: 'All service',
    summary,
    weekday: makeDay(18, 0, 12),
    saturday: makeDay(30, 0, 8),
    sunday: makeDay(30, 0, 8),
  };
  return {
    originCode: 'NHV',
    originSlug: 'usnhv-nhv',
    originName: 'New Haven Union',
    destCode: 'BOS',
    destSlug: 'usbos-ssta',
    destName: 'Boston South Station',
    distanceKm: 200,
    distanceSource: '1.2x_haversine',
    tier: 'Inter-City',
    operators: ['Metro-North', 'Amtrak'],
    modes: ['RAIL'],
    fastestDurMin: 180,
    medianDurMin: 195,
    combined,
    tiers: [combined],
    directOnlySummary: {
      ...summary,
      weekdayGrade: directGrade,
      weekdayHEff: directHEff,
      weekendGrade: directGrade,
      weekendHEff: directHEff,
    },
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'gtfs',
    transferSummary: opts.transferSummary,
  };
}

describe('resolveTransferBadgeLabel', () => {
  it('falls back to kind label when label duplicates atStopName (case/whitespace normalized)', () => {
    const xfer: JourneyTransfer = {
      atStopName: 'Grand Central Terminal',
      walkMin: 4,
      kind: 'in-station',
      waitMinTypical: 12,
      label: '  grand   central terminal ',
    };
    expect(resolveTransferBadgeLabel(xfer)).toBe('In-station transfer');
  });

  it('falls back to kind label when label duplicates atStopName → toStopName or -> form', () => {
    const arrowXfer: JourneyTransfer = {
      atStopName: 'Penn Station',
      toStopName: 'Herald Square',
      walkMin: 5,
      kind: 'street-walk',
      waitMinTypical: 8,
      label: 'Penn Station → Herald Square',
    };
    const asciiArrowXfer: JourneyTransfer = {
      ...arrowXfer,
      label: 'penn station -> herald square',
    };
    expect(resolveTransferBadgeLabel(arrowXfer)).toBe('Walk transfer');
    expect(resolveTransferBadgeLabel(asciiArrowXfer)).toBe('Walk transfer');
  });

  it('preserves distinct custom labels', () => {
    const xfer: JourneyTransfer = {
      atStopName: 'San Jose Diridon',
      walkMin: 4,
      kind: 'in-station',
      waitMinTypical: 20,
      label: 'Platform transfer',
    };
    expect(resolveTransferBadgeLabel(xfer)).toBe('Platform transfer');
  });

  it('covers all transfer kind fallbacks', () => {
    const base = {atStopName: 'Hub', waitMinTypical: 10};
    expect(
      resolveTransferBadgeLabel({...base, walkMin: 5, kind: 'street-walk'}),
    ).toBe('Walk transfer');
    expect(
      resolveTransferBadgeLabel({...base, walkMin: 3, kind: 'same-complex'}),
    ).toBe('Same complex');
    expect(
      resolveTransferBadgeLabel({...base, walkMin: 2, kind: 'in-station'}),
    ).toBe('In-station transfer');
    expect(resolveTransferBadgeLabel({...base, walkMin: 6})).toBe(
      'Walk transfer',
    );
    expect(resolveTransferBadgeLabel({...base, walkMin: 0})).toBe('Transfer');
  });
});

describe('resolveWalkBadgeLabel', () => {
  it('replaces missing or default raw labels with friendly fallback', () => {
    const base: JourneyTransfer = {
      atStopName: 'Main St',
      toStopName: 'Central Station',
      walkMin: 5,
      waitMinTypical: 0,
    };
    expect(resolveWalkBadgeLabel(base, 'Walk to station', 'Access walk')).toBe(
      'Walk to station',
    );
    expect(
      resolveWalkBadgeLabel(
        {...base, label: '  access walk '},
        'Walk to station',
        'Access walk',
      ),
    ).toBe('Walk to station');
    expect(
      resolveWalkBadgeLabel(
        {...base, label: 'Egress walk'},
        'Walk from station',
        'Egress walk',
      ),
    ).toBe('Walk from station');
  });

  it('replaces labels duplicating stop names and preserves custom labels', () => {
    const walk: JourneyTransfer = {
      atStopName: 'Grand Central',
      toStopName: 'Bryant Park',
      walkMin: 6,
      waitMinTypical: 0,
      label: 'grand central',
    };
    expect(resolveWalkBadgeLabel(walk, 'Walk to station', 'Access walk')).toBe(
      'Walk to station',
    );
    expect(
      resolveWalkBadgeLabel(
        {...walk, label: 'bryant park'},
        'Walk from station',
        'Egress walk',
      ),
    ).toBe('Walk from station');
    expect(
      resolveWalkBadgeLabel(
        {...walk, label: '42nd St footpath'},
        'Walk to station',
        'Access walk',
      ),
    ).toBe('42nd St footpath');
  });
});

describe('JourneyBreakdown', () => {
  it('returns empty output when neither direct note nor journey chain applies', () => {
    const trip = makeTrip({});
    const html = renderToString(
      <JourneyBreakdown
        trip={trip}
        activeTier={trip.combined}
        hasTransferLift={false}
      />,
    );
    expect(html).toBe('');
  });

  it('renders .trip-transfer-note when hasTransferLift is true without transferSummary', () => {
    const trip = makeTrip({directGrade: 'D', directHEff: 45});
    const html = renderToString(
      <JourneyBreakdown
        trip={trip}
        activeTier={trip.combined}
        hasTransferLift={true}
      />,
    );
    expect(html).toContain('trip-transfer-note');
    expect(html).toContain('Practical transfer note:');
    expect(html).toContain('WD D (45 min)');
    expect(html).not.toContain('trip-journey-block');
  });

  it('renders multi-leg chain with access walk, deduped hub label, egress walk, and bottleneck note', () => {
    const transferSummary: TransferSummary = {
      maxTransfers: 1,
      typicalTransfers: 1,
      includesWalkTransfer: true,
      totalWalkMinTypical: 9,
      spansMultipleDays: true,
      directTripCount: 0,
      transferTripCount: 1,
      calculationNote: 'Combined itinerary scored across timed connections.',
      accessWalk: {
        atStopName: 'Origin Stop',
        toStopName: 'New Haven Union',
        walkMin: 3,
        waitMinTypical: 0,
        label: 'Access walk',
      },
      representativeLegs: [
        {
          feedId: 'mnr',
          operator: 'Metro-North',
          serviceName: 'New Haven Line',
          mode: 'RAIL',
          fromStopName: 'New Haven Union',
          toStopName: 'Grand Central Terminal',
          fromStopSlug: 'usnhv-nhv',
          toStopSlug: 'usnyc-gct',
          rideMinTypical: 110,
          wdGrade: 'B',
          weGrade: 'C',
          wdHEff: 20,
          tier: 'Regional',
          transferAfter: {
            atStopName: 'Grand Central Terminal',
            atStopSlug: 'usnyc-gct',
            walkMin: 4,
            kind: 'in-station',
            waitMinTypical: 15,
            penaltyMin: 6,
            label: 'Grand Central Terminal',
          },
        },
        {
          feedId: 'amtrak',
          operator: 'Amtrak',
          serviceName: 'Northeast Regional',
          mode: 'RAIL',
          fromStopName: 'Grand Central Terminal',
          toStopName: 'Boston South Station',
          rideMinTypical: 185,
          wdGrade: 'C',
          weGrade: 'C',
          wdHEff: 45,
          tier: 'Inter-City',
        },
      ],
      egressWalk: {
        atStopName: 'Boston South Station',
        toStopName: 'Downtown',
        walkMin: 2,
        waitMinTypical: 0,
        label: 'Egress walk',
      },
      bottleneckNote: 'Evening headway sets the effective wait floor.',
    };

    const trip = makeTrip({transferSummary});
    const html = renderToString(
      <JourneyBreakdown
        trip={trip}
        activeTier={trip.combined}
        hasTransferLift={true}
      />,
    );

    expect(html).toContain('trip-journey-block');
    expect(html).toContain('Representative journey &amp; transfers');
    expect(html).toContain('Multi-day itinerary');
    expect(html).toContain('Walk to station');
    expect(html).toContain('Walk from station');
    expect(html).toContain('In-station transfer');
    expect(html).not.toContain('Grand Central TerminalGrand Central Terminal');
    expect(html).toContain('Evening headway sets the effective wait floor.');
  });

  it('renders weekend direct baseline when only weekend grade lifts', () => {
    const trip = makeTrip({});
    Object.assign(trip.combined.summary, {
      weekdayGrade: 'B',
      weekdayHEff: 18,
      directWeekdayGrade: 'B',
      directWeekdayHEff: 18,
      weekendGrade: 'B',
      weekendHEff: 20,
      directWeekendGrade: 'D',
      directWeekendHEff: 55,
    });
    const html = renderToString(
      <JourneyBreakdown
        trip={trip}
        activeTier={trip.combined}
        hasTransferLift
      />,
    );
    expect(html).toContain('WE D (55 min)');
    expect(html).not.toContain('WD B (18 min)');
  });
});
