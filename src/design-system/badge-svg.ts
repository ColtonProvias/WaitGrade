import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {
  BOTTOM_SPECS,
  HORIZONTAL_SPECS,
  MONO_FONT,
  STACK_RIGHT_SPECS,
  formatBadgeAriaLabel,
  resolveCondensedSublabel,
  resolveLabels,
  safeId,
  type BadgeLabelMode,
  type BadgeOptions,
} from './badge-specs.js';
import {renderGradeTileSvg} from './grade-tile.js';
import {waitgradeGlyphInner} from './logo.js';
import {xmlEsc} from './tokens.js';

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

function renderInlineRow(opts: {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  grade: string;
  is247?: boolean;
  tileSize: number;
  pFs: number;
  labelInk: string;
  sub?: string;
  subFs?: number;
  subInk?: string;
  surface: 'light' | 'dark';
  hatchId: string;
}): string {
  const tileY = opts.y + (opts.h - opts.tileSize) / 2;
  const subText = opts.sub?.trim() ?? '';
  const gap = 4;
  const labelW = opts.label.length * opts.pFs * 0.62;
  const subW = subText ? (opts.subFs ?? 7.5) * 0.6 * subText.length + gap : 0;
  const contentW = labelW + gap + opts.tileSize + subW;
  const startX = opts.x + (opts.w - contentW) / 2;
  const labelY = opts.y + opts.h / 2 + opts.pFs * 0.355;
  const tileX = startX + labelW + gap;
  const subHtml = subText
    ? `<text x="${(tileX + opts.tileSize + gap).toFixed(2)}" y="${(opts.y + opts.h / 2 + (opts.subFs ?? 7.5) * 0.355).toFixed(2)}" font-family="${MONO_FONT}" font-size="${opts.subFs ?? 7.5}" font-weight="600" fill="${opts.subInk ?? opts.labelInk}">${xmlEsc(subText)}</text>`
    : '';

  return (
    `<text x="${startX.toFixed(2)}" y="${labelY.toFixed(2)}" font-family="${MONO_FONT}" font-size="${opts.pFs}" font-weight="700" fill="${opts.labelInk}">${opts.label} </text>` +
    renderGradeTileSvg(opts.grade, {
      x: tileX,
      y: tileY,
      size: opts.tileSize,
      is247: opts.is247,
      surface: opts.surface,
      hatchId: opts.hatchId,
    }) +
    subHtml
  );
}

/**
 * Renders a self-contained XML SVG WaitGrade badge using canonical `1:1` square
 * grade tiles (`renderGradeTileSvg`) inside an AC-3 framed card container.
 * Defaults to `'compact'` labels on `micro`/`compact` and `'full'` labels on `standard`/`hero`.
 * Uses `1C-Underline` bars when `wd247`/`we247` are `true`.
 */
export function renderBadgeSvg(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const wd247 = wdG !== '—' && Boolean(opts.wd247);
  const we247 = weG !== '—' && Boolean(opts.we247);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const surface = opts.surface === 'dark' ? 'dark' : 'light';
  const darkSurface = surface === 'dark';
  const condense = opts.condense ?? true;
  const fixedWidth = (opts.width ?? 'fixed') === 'fixed';
  const labelMode: BadgeLabelMode =
    opts.labelMode ??
    (size === 'micro' || size === 'compact' ? 'compact' : 'full');
  const lbl = resolveLabels(labelMode);
  const {wdSub = '', weSub = ''} = lockup === 'stack_right' ? opts : {};
  const uid = opts.uid
    ? safeId(opts.uid)
    : safeId(
        `wg_${wdG}${wd247 ? '247' : ''}_${weG}${we247 ? '247' : ''}_${lockup}_${size}_${surface}`,
      );

  const frameBg = darkSurface ? '#101318' : '#FDFDFC';
  const keyline = darkSurface ? '#F3F4F6' : '#111827';
  const divider = darkSurface ? '#2B3340' : '#D8DCE2';
  const labelInk = darkSurface ? '#9CA3AF' : '#4B5563';
  const subInk = darkSurface ? '#F3F4F6' : '#111827';
  const logoBoxBg = darkSurface ? '#E5E7EB' : '#1F2937';
  const glyphOnDark = !darkSurface;
  const isCondensed = condense && shouldCondenseDaily(wdG, weG, wd247, we247);
  const hatchId = `hatch_${uid}`;
  const clipId = `clip_${uid}`;
  const titleText = formatBadgeAriaLabel(
    wdG,
    weG,
    isCondensed,
    wdSub,
    weSub,
    wd247,
    we247,
  );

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
    const glyphX = leftW + (spec.logoW - spec.gsz) / 2;
    const glyphY = (spec.totalH - spec.gsz) / 2;
    const subTxt = resolveCondensedSublabel(wdSub, weSub);

    const innerBody = isCondensed
      ? `<rect x="0" y="0" width="${leftW}" height="${spec.totalH}" fill="${frameBg}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${spec.dailyLabelY}" font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800" fill="${labelInk}" text-anchor="middle" letter-spacing="0.4">${lbl.daily}</text>` +
        renderGradeTileSvg(wdG, {
          x: (leftW - spec.tile) / 2 - (subTxt ? subTxt.length * 2.2 : 0),
          y: spec.dailyTileY,
          size: spec.tile,
          is247: wd247,
          surface,
          hatchId,
        }) +
        (subTxt
          ? `<text x="${((leftW + spec.tile) / 2 - subTxt.length * 2.2 + 5).toFixed(2)}" y="${(spec.dailyTileY + spec.tile / 2 + spec.sFs * 0.355).toFixed(2)}" font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="700" fill="${subInk}">${xmlEsc(subTxt)}</text>`
          : '') +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark)
      : `<rect x="0" y="0" width="${leftW}" height="${spec.totalH}" fill="${frameBg}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="0" y1="${spec.rowH}" x2="${leftW}" y2="${spec.rowH}" stroke="${divider}" stroke-width="1"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        renderInlineRow({
          x: 0,
          y: 0,
          w: leftW,
          h: spec.rowH,
          label: lbl.wd,
          grade: wdG,
          is247: wd247,
          tileSize: spec.tile,
          pFs: spec.pFs,
          labelInk,
          sub: wdSub,
          subFs: spec.sFs,
          subInk,
          surface,
          hatchId,
        }) +
        renderInlineRow({
          x: 0,
          y: spec.rowH,
          w: leftW,
          h: spec.rowH,
          label: lbl.we,
          grade: weG,
          is247: we247,
          tileSize: spec.tile,
          pFs: spec.pFs,
          labelInk,
          sub: weSub,
          subFs: spec.sFs,
          subInk,
          surface,
          hatchId,
        }) +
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
    const glyphX = (topW - spec.gsz) / 2;
    const glyphY = spec.cellH + (spec.tabH - spec.gsz) / 2;
    const labelY = size === 'hero' ? 16 : size === 'standard' ? 13 : 11;
    const tileY = size === 'hero' ? 22 : size === 'standard' ? 17 : 14;

    const renderStackedCell = (
      cx: number,
      label: string,
      g: string,
      is247: boolean,
    ) =>
      `<text x="${cx.toFixed(2)}" y="${labelY}" text-anchor="middle" fill="${labelInk}" font-family="${MONO_FONT}" font-size="${spec.pFs}" font-weight="700">${label}</text>` +
      renderGradeTileSvg(g, {
        x: cx - spec.tile / 2,
        y: tileY,
        size: spec.tile,
        is247,
        surface,
        hatchId,
      });

    const footerBar =
      `<rect x="0" y="${spec.cellH}" width="${topW}" height="${spec.tabH}" fill="${logoBoxBg}"/>` +
      `<line x1="0" y1="${spec.cellH}" x2="${topW}" y2="${spec.cellH}" stroke="${keyline}" stroke-width="1.5"/>` +
      waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark);

    const topCells = isCondensed
      ? `<rect x="0" y="0" width="${topW}" height="${spec.cellH}" fill="${frameBg}"/>` +
        renderStackedCell(topW / 2, lbl.daily, wdG, wd247) +
        footerBar
      : `<rect x="0" y="0" width="${topW}" height="${spec.cellH}" fill="${frameBg}"/>` +
        `<line x1="${spec.cellW}" y1="0" x2="${spec.cellW}" y2="${spec.cellH}" stroke="${divider}" stroke-width="1"/>` +
        renderStackedCell(spec.cellW / 2, lbl.wd, wdG, wd247) +
        renderStackedCell(spec.cellW + spec.cellW / 2, lbl.we, weG, we247) +
        footerBar;

    return wrapSvgDocument({
      width: topW,
      height: totalH,
      title: titleText,
      keyline,
      hatchId,
      clipId,
      darkSurface,
      body: topCells,
    });
  }

  // Horizontal lockups: 'none' | 'right'
  const spec =
    size === 'micro' || size === 'standard'
      ? HORIZONTAL_SPECS[size]
      : HORIZONTAL_SPECS.compact;
  const hasLogo = lockup === 'right' && spec.wLogo > 0;
  const effLogoW = hasLogo ? spec.wLogo : 0;
  const cellW = labelMode === 'full' ? spec.svgWFullCell : spec.svgWCell;
  const wMain = isCondensed && !fixedWidth ? spec.svgSlimCondW : cellW * 2;
  const totalW = wMain + effLogoW;

  const mainSvg = isCondensed
    ? `<rect x="0" y="0" width="${wMain}" height="${spec.h}" fill="${frameBg}"/>` +
      renderInlineRow({
        x: 0,
        y: 0,
        w: wMain,
        h: spec.h,
        label: lbl.daily,
        grade: wdG,
        is247: wd247,
        tileSize: spec.tile,
        pFs: spec.cPFs,
        labelInk,
        surface,
        hatchId,
      })
    : `<rect x="0" y="0" width="${wMain}" height="${spec.h}" fill="${frameBg}"/>` +
      `<line x1="${cellW}" y1="0" x2="${cellW}" y2="${spec.h}" stroke="${divider}" stroke-width="1"/>` +
      renderInlineRow({
        x: 0,
        y: 0,
        w: cellW,
        h: spec.h,
        label: lbl.wd,
        grade: wdG,
        is247: wd247,
        tileSize: spec.tile,
        pFs: spec.pFs,
        labelInk,
        surface,
        hatchId,
      }) +
      renderInlineRow({
        x: cellW,
        y: 0,
        w: cellW,
        h: spec.h,
        label: lbl.we,
        grade: weG,
        is247: we247,
        tileSize: spec.tile,
        pFs: spec.pFs,
        labelInk,
        surface,
        hatchId,
      });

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
