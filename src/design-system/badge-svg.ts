import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {
  BOTTOM_SPECS,
  HORIZONTAL_SPECS,
  MONO_FONT,
  SANS_FONT,
  STACK_RIGHT_SPECS,
  formatBadgeAriaLabel,
  resolveCondensedSublabel,
  resolveLabels,
  safeId,
  type BadgeLabelMode,
  type BadgeOptions,
} from './badge-specs.js';
import {is247Grade} from './grade-tile.js';
import {waitgradeGlyphInner} from './logo.js';
import {GRADE_META, GRADE_META_DARK, baseGradeKey, xmlEsc} from './tokens.js';

function renderSvgUnderline(
  cx: number,
  baseY: number,
  g: string,
  fg: string,
  fs: number,
  uH: number,
): string {
  const key = baseGradeKey(g);
  if (key === '—' || !is247Grade(g)) {
    return '';
  }
  const w = Math.max(7, fs * 0.72);
  return `<rect x="${(cx - w / 2).toFixed(2)}" y="${(baseY + 1.5).toFixed(2)}" width="${w.toFixed(2)}" height="${uH}" rx="0.5" fill="${fg}"/>`;
}

function renderHatchPattern(hatchId: string, darkSurface: boolean): string {
  const hatchBg = darkSurface ? '#181D24' : '#F3F4F6';
  const hatchLine = darkSurface ? '#303946' : '#CFD4DC';
  return (
    `<pattern id="${hatchId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
    `<rect width="6" height="6" fill="${hatchBg}"/>` +
    `<line x1="0" y1="0" x2="0" y2="6" stroke="${hatchLine}" stroke-width="2"/>` +
    `</pattern>`
  );
}

interface SvgDocumentOptions {
  readonly width: number;
  readonly height: number;
  readonly frameHeight?: number;
  readonly title: string;
  readonly keyline: string;
  readonly hatchId: string;
  readonly clipId: string;
  readonly darkSurface: boolean;
  readonly body: string;
  readonly extra?: string;
}

function wrapSvgDocument(opts: SvgDocumentOptions): string {
  const frameH = opts.frameHeight ?? opts.height;
  const escapedTitle = xmlEsc(opts.title);
  const clipRect = `<rect x="0.75" y="0.75" width="${opts.width - 1.5}" height="${frameH - 1.5}" rx="3"/>`;
  const borderRect = `<rect x="0.75" y="0.75" width="${opts.width - 1.5}" height="${frameH - 1.5}" rx="3" fill="none" stroke="${opts.keyline}" stroke-width="1.5"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.width}" height="${opts.height}" viewBox="0 0 ${opts.width} ${opts.height}" role="img" aria-label="${escapedTitle}">` +
    `<title>${escapedTitle}</title>` +
    `<defs>${renderHatchPattern(opts.hatchId, opts.darkSurface)}<clipPath id="${opts.clipId}">${clipRect}</clipPath></defs>` +
    `<g clip-path="url(#${opts.clipId})">${opts.body}</g>` +
    borderRect +
    (opts.extra ?? '') +
    `</svg>`
  );
}

/**
 * Renders a self-contained XML SVG WaitGrade badge for `/badge/*.svg` endpoints and embeds.
 * Defaults to `'compact'` labels on `micro`/`compact` and `'full'` labels on `standard`/`hero`.
 * Never renders `★` visually; uses `1C-Underline` bars for 24/7 service.
 */
export function renderBadgeSvg(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? true;
  const fixedWidth = (opts.width ?? 'fixed') === 'fixed';
  const labelMode: BadgeLabelMode =
    opts.labelMode ??
    (size === 'micro' || size === 'compact' ? 'compact' : 'full');
  const lbl = resolveLabels(labelMode);
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';
  const uid = opts.uid
    ? safeId(opts.uid)
    : safeId(`wg_${wdG}_${weG}_${lockup}_${size}_${opts.surface ?? 'light'}`);

  const keyline = darkSurface ? '#F3F4F6' : '#111827';
  const logoBoxBg = darkSurface ? '#E5E7EB' : '#1F2937';
  const glyphOnDark = !darkSurface;
  const isCondensed = condense && shouldCondenseDaily(wdG, weG);
  const hatchId = `hatch_${uid}`;
  const clipId = `clip_${uid}`;

  const svgFill = (g: string): {fill: string; fg: string; key: string} => {
    const key = baseGradeKey(g);
    if (key === '—') {
      return {
        fill: `url(#${hatchId})`,
        fg: darkSurface ? GRADE_META_DARK['—'].fg : GRADE_META['—'].fg,
        key,
      };
    }
    const meta = darkSurface ? GRADE_META_DARK[key] : GRADE_META[key];
    return {fill: meta.bg, fg: meta.fg, key};
  };

  const wdC = svgFill(wdG);
  const weC = svgFill(weG);
  const titleText = formatBadgeAriaLabel(wdG, weG, isCondensed, wdSub, weSub);

  if (lockup === 'stack_right') {
    const spec =
      STACK_RIGHT_SPECS[size === 'standard' ? 'standard' : 'compact'];
    const hasSub = Boolean(wdSub || weSub);
    const leftW =
      labelMode === 'full'
        ? hasSub
          ? spec.leftFullSubW
          : spec.leftFullW
        : hasSub
          ? spec.leftSubW
          : spec.leftW;
    const totalW = leftW + spec.logoW;
    const rowH = spec.totalH / 2;
    const glyphX = leftW + (spec.logoW - spec.gsz) / 2;
    const glyphY = (spec.totalH - spec.gsz) / 2;
    const subTxt = resolveCondensedSublabel(wdSub, weSub);
    const wdBaseY = rowH / 2 + spec.gFs * 0.355;
    const weBaseY = rowH + rowH / 2 + spec.gFs * 0.355;

    const innerBody = isCondensed
      ? `<rect x="0" y="0" width="${leftW}" height="${spec.totalH}" fill="${wdC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${spec.dailyLabelY}" font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle" letter-spacing="0.5">${lbl.daily}</text>` +
        `<text x="${leftW / 2}" y="${spec.dailyGradeY}" font-family="${SANS_FONT}" font-size="${spec.cGFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle">${xmlEsc(wdC.key)}${subTxt ? `<tspan font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="700"> ${xmlEsc(subTxt)}</tspan>` : ''}</text>` +
        renderSvgUnderline(
          leftW / 2,
          spec.dailyGradeY,
          wdG,
          wdC.fg,
          spec.cGFs,
          2,
        ) +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark)
      : `<rect x="0" y="0" width="${leftW}" height="${rowH}" fill="${wdC.fill}"/>` +
        `<rect x="0" y="${rowH}" width="${leftW}" height="${rowH}" fill="${weC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="0" y1="${rowH}" x2="${leftW}" y2="${rowH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${wdBaseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.wd} </tspan>${xmlEsc(wdC.key)}${wdSub ? `<tspan font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="600"> ${xmlEsc(wdSub)}</tspan>` : ''}</text>` +
        renderSvgUnderline(leftW / 2, wdBaseY, wdG, wdC.fg, spec.gFs, 1.5) +
        `<text x="${leftW / 2}" y="${weBaseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.we} </tspan>${xmlEsc(weC.key)}${weSub ? `<tspan font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="600"> ${xmlEsc(weSub)}</tspan>` : ''}</text>` +
        renderSvgUnderline(leftW / 2, weBaseY, weG, weC.fg, spec.gFs, 1.5) +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark);

    return wrapSvgDocument({
      width: totalW,
      height: spec.totalH,
      title: titleText,
      keyline,
      hatchId,
      clipId,
      darkSurface,
      body: innerBody,
    });
  }

  if (lockup === 'bottom') {
    const spec =
      size === 'hero' || size === 'standard'
        ? BOTTOM_SPECS[size]
        : BOTTOM_SPECS.compact;
    const topW = isCondensed
      ? fixedWidth
        ? spec.cellW * 2
        : spec.slimCondW
      : spec.cellW * 2;
    const totalH = spec.cellH + spec.tabH;
    const tabX = (topW - spec.tabW) / 2;
    const glyphX = (topW - spec.gsz) / 2;
    const glyphY = spec.cellH + (spec.tabH - spec.gsz) / 2;
    const condSubTxt = resolveCondensedSublabel(wdSub, weSub);
    const hasHeroCondSub = size === 'hero' && Boolean(condSubTxt);
    const hasHeroWdSub = size === 'hero' && Boolean(wdSub);
    const hasHeroWeSub = size === 'hero' && Boolean(weSub);
    const baseY = spec.cellH / 2 + spec.gFs * 0.355;
    const uH = size === 'hero' ? 2.5 : 1.5;

    const topCells = isCondensed
      ? `<rect x="0" y="0" width="${topW}" height="${spec.cellH}" fill="${wdC.fill}"/>` +
        `<text x="${topW / 2}" y="${hasHeroCondSub ? 26.5 : baseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}" font-weight="800">${lbl.daily} </tspan>${xmlEsc(wdC.key)}</text>` +
        renderSvgUnderline(
          topW / 2,
          hasHeroCondSub ? 26.5 : baseY,
          wdG,
          wdC.fg,
          spec.gFs,
          uH,
        ) +
        (hasHeroCondSub
          ? `<text x="${topW / 2}" y="42" text-anchor="middle" fill="${wdC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(condSubTxt)}</text>`
          : '')
      : `<rect x="0" y="0" width="${spec.cellW}" height="${spec.cellH}" fill="${wdC.fill}"/>` +
        `<rect x="${spec.cellW}" y="0" width="${spec.cellW}" height="${spec.cellH}" fill="${weC.fill}"/>` +
        `<line x1="${spec.cellW}" y1="0" x2="${spec.cellW}" y2="${spec.cellH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${spec.cellW / 2}" y="${hasHeroWdSub ? 26.5 : baseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.wd} </tspan>${xmlEsc(wdC.key)}</text>` +
        renderSvgUnderline(
          spec.cellW / 2,
          hasHeroWdSub ? 26.5 : baseY,
          wdG,
          wdC.fg,
          spec.gFs,
          uH,
        ) +
        (hasHeroWdSub
          ? `<text x="${spec.cellW / 2}" y="42" text-anchor="middle" fill="${wdC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(wdSub)}</text>`
          : '') +
        `<text x="${spec.cellW + spec.cellW / 2}" y="${hasHeroWeSub ? 26.5 : baseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.we} </tspan>${xmlEsc(weC.key)}</text>` +
        renderSvgUnderline(
          spec.cellW + spec.cellW / 2,
          hasHeroWeSub ? 26.5 : baseY,
          weG,
          weC.fg,
          spec.gFs,
          uH,
        ) +
        (hasHeroWeSub
          ? `<text x="${spec.cellW + spec.cellW / 2}" y="42" text-anchor="middle" fill="${weC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(weSub)}</text>`
          : '');

    return wrapSvgDocument({
      width: topW,
      height: totalH,
      frameHeight: spec.cellH,
      title: titleText,
      keyline,
      hatchId,
      clipId,
      darkSurface,
      body: topCells,
      extra:
        `<rect x="${tabX}" y="${spec.cellH - 0.75}" width="${spec.tabW}" height="${spec.tabH}" rx="2.5" fill="${logoBoxBg}" stroke="${keyline}" stroke-width="1.5"/>` +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark),
    });
  }

  // Horizontal lockups: 'none' | 'right'
  const spec =
    size === 'micro' || size === 'standard'
      ? HORIZONTAL_SPECS[size]
      : HORIZONTAL_SPECS.compact;
  const hasLogo = lockup === 'right' && spec.wLogo > 0;
  const effLogoW = hasLogo ? spec.wLogo : 0;
  const wMain = isCondensed
    ? fixedWidth
      ? spec.svgWCell * 2
      : spec.svgSlimCondW
    : spec.svgWCell * 2;
  const totalW = wMain + effLogoW;
  const condBaseY = spec.h / 2 + spec.cGFs * 0.355;
  const splitBaseY = spec.h / 2 + spec.gFs * 0.355;

  const mainSvg = isCondensed
    ? `<rect x="0" y="0" width="${wMain}" height="${spec.h}" fill="${wdC.fill}"/>` +
      `<text x="${wMain / 2}" y="${condBaseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.cGFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800">${lbl.daily} </tspan>${xmlEsc(wdC.key)}</text>` +
      renderSvgUnderline(wMain / 2, condBaseY, wdG, wdC.fg, spec.cGFs, 1.5)
    : `<rect x="0" y="0" width="${spec.svgWCell}" height="${spec.h}" fill="${wdC.fill}"/>` +
      `<rect x="${spec.svgWCell}" y="0" width="${spec.svgWCell}" height="${spec.h}" fill="${weC.fill}"/>` +
      `<line x1="${spec.svgWCell}" y1="0" x2="${spec.svgWCell}" y2="${spec.h}" stroke="${keyline}" stroke-width="1.5"/>` +
      `<text x="${spec.svgWCell / 2}" y="${splitBaseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.wd} </tspan>${xmlEsc(wdC.key)}</text>` +
      renderSvgUnderline(
        spec.svgWCell / 2,
        splitBaseY,
        wdG,
        wdC.fg,
        spec.gFs,
        1.5,
      ) +
      `<text x="${spec.svgWCell + spec.svgWCell / 2}" y="${splitBaseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.we} </tspan>${xmlEsc(weC.key)}</text>` +
      renderSvgUnderline(
        spec.svgWCell + spec.svgWCell / 2,
        splitBaseY,
        weG,
        weC.fg,
        spec.gFs,
        1.5,
      );

  const logoSvg = hasLogo
    ? `<rect x="${wMain}" y="0" width="${effLogoW}" height="${spec.h}" fill="${logoBoxBg}"/>` +
      `<line x1="${wMain}" y1="0" x2="${wMain}" y2="${spec.h}" stroke="${keyline}" stroke-width="1.5"/>` +
      waitgradeGlyphInner(
        spec.gsz,
        wMain + (effLogoW - spec.gsz) / 2,
        (spec.h - spec.gsz) / 2,
        glyphOnDark,
      )
    : '';

  return wrapSvgDocument({
    width: totalW,
    height: spec.h,
    title: titleText,
    keyline,
    hatchId,
    clipId,
    darkSurface,
    body: `${mainSvg}${logoSvg}`,
  });
}
