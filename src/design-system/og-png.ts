import {SPEC_VERSION} from '../core/constants.js';
import {pickWorseDay} from '../core/tiers.js';
import type {
  DistanceTier,
  ServiceTierEvaluation,
  StationHubSnapshot,
  TierWinner,
  TripSnapshot,
} from '../core/types.js';
import {
  CANVAS_BG,
  CARD_BG,
  HAIRLINE,
  INK,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  OgCanvas,
  SLATE_INK,
  drawFooterBar,
  drawHeaderFrame,
  drawScheduleTickBar,
  drawSquareGradeTile,
  truncateToWidth,
  wrapLines,
} from './og-card-draw.js';
import {GRADE_META, baseGradeKey} from './tokens.js';

export {OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH};

const SCOPE_FOOTER =
  'Scheduled headways from official feeds · fixed-route rail, metro, BRT & ferry';

function formatPlainAvgWait(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff) || hEff <= 0) {
    return 'None scheduled';
  }
  const half = hEff / 2;
  const rounded = half >= 10 ? Math.round(half).toString() : half.toFixed(1);
  return `~${rounded} min avg wait`;
}

function formatPlainSpacing(grade: string, hEff: number | null): string {
  if (grade === '—' || hEff === null || !Number.isFinite(hEff) || hEff <= 0) {
    return 'No service';
  }
  const mins = hEff >= 10 ? Math.round(hEff).toString() : hEff.toFixed(1);
  return `Every ~${mins} min`;
}

function drawTripGradeSummary(
  canvas: OgCanvas,
  x: number,
  y: number,
  w: number,
  label: string,
  grade: string,
  hEff: number | null,
): void {
  const sq = 96;
  canvas.fillRect(x, y, w, sq + 20, CARD_BG);
  canvas.strokeRect(x, y, w, sq + 20, 1, HAIRLINE);
  drawSquareGradeTile(canvas, x + 10, y + 10, sq, grade, 'b96');
  const infoX = x + sq + 26;
  const maxTextW = w - (infoX - x) - 14;
  canvas.drawText(label.toUpperCase(), infoX, y + 34, 'b18', SLATE_INK);
  canvas.drawText(
    truncateToWidth(canvas, formatPlainAvgWait(hEff), 'b26', maxTextW),
    infoX,
    y + 68,
    'b26',
    INK,
  );
  canvas.drawText(
    truncateToWidth(canvas, formatPlainSpacing(grade, hEff), 'r24', maxTextW),
    infoX,
    y + 98,
    'r24',
    SLATE_INK,
  );
}

/**
 * Renders the canonical `1200×630` site-wide default OpenGraph PNG card showcasing WaitGrade's
 * Civic Slate identity, `1:1` square grade tiles with `1C-Underline` (zero `★`), and scope.
 */
export function renderDefaultOgPng(): Uint8Array {
  const canvas = new OgCanvas(CANVAS_BG);
  drawHeaderFrame(
    canvas,
    'FREQUENCY-FIRST TRANSIT SCORECARD',
    `SPEC v${SPEC_VERSION}`,
  );

  canvas.drawText('How long do you actually wait?', 56, 168, 'b42', INK);
  canvas.drawText(
    'Scheduled headways and 24/7 rapid coverage across 10 North American metros,',
    56,
    218,
    'r24',
    SLATE_INK,
  );
  canvas.drawText(
    'Amtrak, and Shinkansen — fixed-route rail, metro, light rail, BRT & ferry.',
    56,
    252,
    'r24',
    SLATE_INK,
  );

  const tiles = ['A★', 'B', 'C', 'D', 'F', '—'] as const;
  const sq = 136;
  const gap = 54;
  const startX = 56;
  const tileY = 304;
  for (let i = 0; i < tiles.length; i++) {
    const g = tiles[i];
    const tx = startX + i * (sq + gap);
    drawSquareGradeTile(canvas, tx, tileY, sq, g, 'b96');
    const sub = GRADE_META[baseGradeKey(g)].feel;
    canvas.drawText(sub, tx + sq / 2, tileY + sq + 32, 'b18', INK, 'center');
  }

  canvas.drawText('Underline = 24/7 service', 56, 508, 'b18', SLATE_INK);
  drawFooterBar(canvas, SCOPE_FOOTER, 'waitgrade.org');
  return canvas.toPng();
}

/**
 * Renders a `1200×630` OpenGraph PNG card for a specific corridor trip page with canonical
 * `1:1` square tiles, plain-English avg wait captions, and dual Weekday/Weekend tick bars.
 */
export function renderTripOgPng(
  trip: TripSnapshot,
  selectedTier: ServiceTierEvaluation = trip.combined,
): Uint8Array {
  const canvas = new OgCanvas(CANVAS_BG);
  const isCustomTier = selectedTier.slug.toLowerCase() !== 'combined';
  const baseTierLabel = `${trip.tier.toUpperCase()} CORRIDOR · ${trip.distanceKm.toFixed(1)} KM`;
  const tierLabel = isCustomTier
    ? truncateToWidth(
        canvas,
        `${baseTierLabel} · ${selectedTier.name.toUpperCase()}`,
        'b18',
        740,
      )
    : baseTierLabel;
  drawHeaderFrame(canvas, tierLabel, `SPEC v${SPEC_VERSION}`);

  const titleLines = wrapLines(
    canvas,
    `${trip.originName} → ${trip.destName}`,
    'b42',
    OG_IMAGE_WIDTH - 112,
    2,
  );
  let cursorY = 144;
  for (const line of titleLines) {
    canvas.drawText(line, 56, cursorY, 'b42', INK);
    cursorY += 48;
  }

  const fastestDur = isCustomTier
    ? (selectedTier.weekday.minDurMin ??
      selectedTier.saturday.minDurMin ??
      selectedTier.sunday.minDurMin ??
      trip.fastestDurMin)
    : trip.fastestDurMin;
  const durText =
    fastestDur !== null
      ? `~${Math.round(fastestDur)} min fastest`
      : 'Scheduled corridor';
  const ops = trip.operators.slice(0, 3).join(' · ') || 'Official schedule';
  const subText = isCustomTier
    ? `${ops} · ${selectedTier.name} · ${durText}`
    : `${ops} · ${durText}`;
  canvas.drawText(
    truncateToWidth(canvas, subText, 'r24', OG_IMAGE_WIDTH - 112),
    56,
    cursorY + 2,
    'r24',
    SLATE_INK,
  );

  const sum = selectedTier.summary;
  const tileY = 264;
  const halfW = 532;
  const wdLabel =
    sum.weekdayGrade === '—' && sum.weekendGrade === '—'
      ? 'No service'
      : sum.weekendGrade === '—'
        ? 'Weekday (Weekdays only)'
        : 'Weekday';
  const weLabel =
    sum.weekdayGrade === '—' && sum.weekendGrade === '—'
      ? 'No service'
      : sum.weekdayGrade === '—'
        ? 'Weekend (Weekends only)'
        : 'Weekend';

  drawTripGradeSummary(
    canvas,
    56,
    tileY,
    halfW,
    wdLabel,
    sum.weekdayGrade,
    sum.weekdayHEff,
  );
  drawTripGradeSummary(
    canvas,
    56 + halfW + 24,
    tileY,
    halfW,
    weLabel,
    sum.weekendGrade,
    sum.weekendHEff,
  );

  // Dual labeled Weekday / Weekend real departure-tick bars (29/25/20/13/7px heights)
  const worseWe = pickWorseDay(selectedTier.saturday, selectedTier.sunday);
  const barY = 424;
  const barH = 42;
  drawScheduleTickBar(
    canvas,
    56,
    barY,
    halfW,
    barH,
    'Weekday departures (00:00–24:00)',
    selectedTier.weekday.departuresMod1440,
    trip.tier,
  );
  drawScheduleTickBar(
    canvas,
    56 + halfW + 24,
    barY,
    halfW,
    barH,
    'Weekend departures (00:00–24:00)',
    worseWe.departuresMod1440,
    trip.tier,
  );

  const has247 =
    sum.weekdayGrade.includes('★') || sum.weekendGrade.includes('★');
  if (has247) {
    canvas.drawText('Underline = 24/7 service', 56, 514, 'b18', SLATE_INK);
  }

  const footerUrl = isCustomTier
    ? `waitgrade.org/trip/${trip.originSlug}/${trip.destSlug}?service=${encodeURIComponent(selectedTier.slug)}`
    : `waitgrade.org/trip/${trip.originSlug}/${trip.destSlug}`;
  drawFooterBar(canvas, SCOPE_FOOTER, footerUrl, isCustomTier ? 480 : 380);
  return canvas.toPng();
}

/**
 * Renders a `1200×630` OpenGraph PNG card for a station hub page with aligned
 * `WEEKDAY` / `WEEKEND` column headers, `1:1` square tiles, routes grouped by tier,
 * and a `* Weekends only` footnote when applicable.
 */
export function renderStationOgPng(station: StationHubSnapshot): Uint8Array {
  const canvas = new OgCanvas(CANVAS_BG);
  drawHeaderFrame(
    canvas,
    `STATION HUB · ${station.code.toUpperCase()}`,
    `SPEC v${SPEC_VERSION}`,
  );

  const titleLines = wrapLines(
    canvas,
    station.name,
    'b42',
    OG_IMAGE_WIDTH - 112,
    2,
  );
  let cursorY = 144;
  for (const line of titleLines) {
    canvas.drawText(line, 56, cursorY, 'b42', INK);
    cursorY += 48;
  }
  canvas.drawText(
    truncateToWidth(
      canvas,
      `${station.location} · ${station.destinations.length} reachable corridors`,
      'r24',
      OG_IMAGE_WIDTH - 112,
    ),
    56,
    cursorY + 2,
    'r24',
    SLATE_INK,
  );

  const tierEntries: Array<{tier: DistanceTier; winner: TierWinner}> = (
    [
      ['Urban', station.bestByTier.Urban],
      ['Regional', station.bestByTier.Regional],
      ['Inter-City', station.bestByTier['Inter-City']],
      ['Long-Distance', station.bestByTier['Long-Distance']],
    ] as const
  )
    .filter((entry): entry is [DistanceTier, TierWinner] => entry[1] !== null)
    .map(([tier, winner]) => ({tier, winner}));

  const tableY = Math.max(250, cursorY + 34);
  const wdColX = 916;
  const weColX = 1044;
  canvas.drawText('BEST ROUTE BY DISTANCE TIER', 56, tableY, 'b18', SLATE_INK);
  canvas.drawText('WEEKDAY', wdColX + 22, tableY, 'b18', SLATE_INK, 'center');
  canvas.drawText('WEEKEND', weColX + 22, tableY, 'b18', SLATE_INK, 'center');
  canvas.fillRect(56, tableY + 10, OG_IMAGE_WIDTH - 112, 1, HAIRLINE);

  let rowY = tableY + 22;
  let hasWeekendsOnly = false;
  let has247 = false;

  for (const entry of tierEntries.slice(0, 4)) {
    const {tier, winner} = entry;
    const isWkndOnly = winner.wdGrade === '—' && winner.weGrade !== '—';
    if (isWkndOnly) {
      hasWeekendsOnly = true;
    }
    if (winner.wdGrade.includes('★') || winner.weGrade.includes('★')) {
      has247 = true;
    }
    const routeLabel = `${tier.toUpperCase()} · ${winner.route}${isWkndOnly ? ' *' : ''}`;
    canvas.drawText(
      truncateToWidth(canvas, routeLabel, 'b26', 820),
      56,
      rowY + 30,
      'b26',
      INK,
    );
    drawSquareGradeTile(canvas, wdColX, rowY, 44, winner.wdGrade, 'b26');
    drawSquareGradeTile(canvas, weColX, rowY, 44, winner.weGrade, 'b26');
    rowY += 56;
    canvas.fillRect(56, rowY - 6, OG_IMAGE_WIDTH - 112, 1, HAIRLINE);
  }

  const footnotes: string[] = [];
  if (has247) {
    footnotes.push('Underline = 24/7 service');
  }
  if (hasWeekendsOnly) {
    footnotes.push('* Weekends only');
  }
  if (footnotes.length > 0) {
    canvas.drawText(footnotes.join(' · '), 56, 520, 'b18', SLATE_INK);
  }

  drawFooterBar(canvas, SCOPE_FOOTER, `waitgrade.org/station/${station.slug}`);
  return canvas.toPng();
}

/**
 * Renders a crisp fallback `1200×630` PNG card when a requested corridor or station is missing.
 */
export function renderMissingOgPng(subtitle: string): Uint8Array {
  const canvas = new OgCanvas(CANVAS_BG);
  drawHeaderFrame(
    canvas,
    'FIXED-ROUTE RAIL, METRO, BRT & FERRY',
    `SPEC v${SPEC_VERSION}`,
  );
  canvas.drawText('No matching corridor or station found', 56, 200, 'b42', INK);
  canvas.drawText(
    truncateToWidth(canvas, subtitle, 'r24', OG_IMAGE_WIDTH - 112),
    56,
    252,
    'r24',
    SLATE_INK,
  );
  drawSquareGradeTile(canvas, 56, 314, 112, '—', 'b96');
  canvas.drawText('STATUS', 194, 348, 'b18', SLATE_INK);
  canvas.drawText(
    'No scheduled direct or evaluated route',
    194,
    384,
    'b26',
    INK,
  );
  canvas.drawText(
    'Search indexed corridors at waitgrade.org/explore',
    194,
    418,
    'r24',
    SLATE_INK,
  );
  drawFooterBar(canvas, SCOPE_FOOTER, 'waitgrade.org');
  return canvas.toPng();
}
