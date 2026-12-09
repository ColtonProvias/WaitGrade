import {normGrade} from '../core/tiers.js';
import {waitgradeGlyphInner, waitgradeGlyphSvg} from './logo.js';
import {GRADE_META, baseGradeKey, cellStyleForGrade, xmlEsc} from './tokens.js';

/** Visual scale preset for WaitGrade badges. */
export type BadgeSize = 'micro' | 'compact' | 'standard' | 'hero';
/** Emblem lockup placement relative to the WD/WE or DAILY cells. */
export type BadgeLockup = 'none' | 'right' | 'bottom' | 'stack_right';
/** Target background polarity controlling badge border keylines. */
export type BadgeSurface = 'light' | 'dark';
/** Width behavior when condensing equal WD and WE grades into DAILY. */
export type BadgeWidthMode = 'fixed' | 'slim';

/** Configuration options for rendering HTML and SVG WaitGrade badges. */
export interface BadgeOptions {
  wd: string | null | undefined;
  we: string | null | undefined;
  size?: BadgeSize;
  lockup?: BadgeLockup;
  surface?: BadgeSurface;
  condense?: boolean;
  width?: BadgeWidthMode;
  wdSub?: string;
  weSub?: string;
  uid?: string;
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function defaultUid(
  wd: string,
  we: string,
  lockup: string,
  size: string,
  surface: string,
): string {
  return safeId(`wg_${wd}_${we}_${lockup}_${size}_${surface}`);
}

/**
 * Pure-HTML composable badge component for inline cards, station tables, and print posters.
 */
export function renderBadgeHtml(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? false;
  const matchPairWidth = (opts.width ?? 'fixed') === 'fixed';
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';

  const keyline = darkSurface ? '#FFFFFF' : '#0B0D10';
  const logoBoxBg = darkSurface ? '#FFFFFF' : '#0B0D10';
  const glyphOnDark = !darkSurface;

  const {bg: wdBg, fg: wdFg} = cellStyleForGrade(wdG, darkSurface);
  const {bg: weBg, fg: weFg} = cellStyleForGrade(weG, darkSurface);
  const isCondensed = Boolean(condense && wdG === weG && wdG !== '—');
  const fmtGradeText = (g: string) => (g === '—' ? 'No service' : g);
  const ariaLabel = isCondensed
    ? `WaitGrade Daily ${fmtGradeText(wdG)}`
    : `WaitGrade Weekday ${fmtGradeText(wdG)}, Weekend ${fmtGradeText(weG)}`;
  const a11yAttrs = `role="img" aria-label="${xmlEsc(ariaLabel)}"`;

  if (lockup === 'stack_right') {
    const hasSub = Boolean(wdSub || weSub);
    const isStd = size === 'standard';
    const leftW = isStd ? (hasSub ? 104 : 70) : hasSub ? 92 : 58;
    const rowH = isStd ? 24 : 19;
    const rW = isStd ? 48 : 38;
    const gsz = isStd ? 28 : 23;
    const pFs = isStd ? '8px' : '7px';
    const gFs = isStd ? '12px' : '10px';
    const sFs = isStd ? '9px' : '8.5px';
    const totalH = rowH * 2 + 3;
    const glyph = waitgradeGlyphSvg(gsz, glyphOnDark);

    if (isCondensed) {
      const subTxt =
        wdSub && (!weSub || wdSub === weSub)
          ? wdSub
          : wdSub && weSub
            ? `${wdSub}/${weSub}`
            : wdSub || weSub;
      const subHtml = subTxt
        ? `<span class="mono" style="font-size:${sFs};font-weight:700;margin-top:1px;">${xmlEsc(subTxt)}</span>`
        : '';
      const cGFs = isStd ? '17px' : '14px';
      const cPFs = isStd ? '8px' : '7px';
      return (
        `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${totalH}px;` +
        `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:${logoBoxBg};">` +
        `<span style="width:${leftW}px;flex:0 0 ${leftW}px;background:${wdBg};color:${wdFg};` +
        `display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2px 4px;line-height:1.05;white-space:nowrap;">` +
        `<span class="mono" style="font-size:${cPFs};font-weight:800;letter-spacing:0.6px;">DAILY</span>` +
        `<span style="display:flex;align-items:baseline;gap:4px;"><span style="font-size:${cGFs};font-weight:800;line-height:1;">${xmlEsc(wdG)}</span>${subHtml}</span>` +
        `</span>` +
        `<span style="width:${rW}px;flex:0 0 ${rW}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
        `</span>`
      );
    }

    const subWdHtml = wdSub
      ? `<span class="mono" style="font-size:${sFs};font-weight:600;margin-left:3px;">${xmlEsc(wdSub)}</span>`
      : '';
    const subWeHtml = weSub
      ? `<span class="mono" style="font-size:${sFs};font-weight:600;margin-left:3px;">${xmlEsc(weSub)}</span>`
      : '';
    return (
      `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${totalH}px;` +
      `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:${logoBoxBg};">` +
      `<span style="width:${leftW}px;flex:0 0 ${leftW}px;display:flex;flex-direction:column;">` +
      `<span style="height:${rowH}px;background:${wdBg};color:${wdFg};display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${pFs};font-weight:700;">WD</span><span style="font-size:${gFs};font-weight:800;">${xmlEsc(wdG)}</span>${subWdHtml}</span>` +
      `<span style="height:${rowH}px;background:${weBg};color:${weFg};border-top:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${pFs};font-weight:700;">WE</span><span style="font-size:${gFs};font-weight:800;">${xmlEsc(weG)}</span>${subWeHtml}</span>` +
      `</span>` +
      `<span style="width:${rW}px;flex:0 0 ${rW}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
      `</span>`
    );
  }

  if (lockup === 'bottom') {
    let cellW = 48;
    let cellH = 22;
    let pFs = '7px';
    let gFs = '10.5px';
    let subFs = '7.5px';
    let tabW = 22;
    let tabH = 14;
    let gsz = 10;
    let condW = 68;
    if (size === 'hero') {
      cellW = 88;
      cellH = 50;
      pFs = '8.5px';
      gFs = '22px';
      subFs = '9.5px';
      tabW = 32;
      tabH = 18;
      gsz = 13;
      condW = 124;
    } else if (size === 'standard') {
      cellW = 58;
      cellH = 30;
      pFs = '7.5px';
      gFs = '12px';
      subFs = '8px';
      tabW = 26;
      tabH = 15;
      gsz = 11;
      condW = 84;
    }
    const effCondW = matchPairWidth ? cellW * 2 : condW;
    const glyph = waitgradeGlyphSvg(gsz, glyphOnDark);

    if (isCondensed) {
      const subHtml = wdSub
        ? `<span class="mono" style="font-size:${subFs};font-weight:700;line-height:1.1;">${xmlEsc(wdSub)}</span>`
        : '';
      const topBox =
        size === 'hero'
          ? `<span style="width:${effCondW}px;flex:0 0 ${effCondW}px;height:${cellH}px;background:${wdBg};color:${wdFg};padding:4px 6px;display:flex;flex-direction:column;align-items:center;justify-content:center;"><span style="display:flex;align-items:baseline;gap:5px;"><span class="mono" style="font-size:${pFs};font-weight:800;letter-spacing:0.4px;">DAILY</span><span style="font-size:${gFs};font-weight:800;line-height:1;">${xmlEsc(wdG)}</span></span>${subHtml}</span>`
          : `<span style="width:${effCondW}px;flex:0 0 ${effCondW}px;height:${cellH}px;background:${wdBg};color:${wdFg};display:flex;align-items:center;justify-content:center;gap:4px;font-size:${gFs};font-weight:800;white-space:nowrap;"><span class="mono" style="font-size:${pFs};font-weight:800;letter-spacing:0.4px;">DAILY</span>${xmlEsc(wdG)}</span>`;
      return (
        `<span ${a11yAttrs} style="display:inline-flex;flex-direction:column;align-items:center;flex-shrink:0;">` +
        `<span class="stamp" style="display:inline-flex;align-items:stretch;border:1.5px solid ${keyline};overflow:hidden;">${topBox}</span>` +
        `<span style="width:${tabW}px;height:${tabH}px;background:${logoBoxBg};border:1.5px solid ${keyline};border-top:none;` +
        `border-radius:0 0 3px 3px;margin-top:-1.5px;display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
        `</span>`
      );
    }

    const subWdHtml = wdSub
      ? `<span class="mono" style="font-size:${subFs};font-weight:700;line-height:1.1;">${xmlEsc(wdSub)}</span>`
      : '';
    const subWeHtml = weSub
      ? `<span class="mono" style="font-size:${subFs};font-weight:700;line-height:1.1;">${xmlEsc(weSub)}</span>`
      : '';

    const topWd =
      size === 'hero'
        ? `<span style="width:${cellW}px;flex:0 0 ${cellW}px;background:${wdBg};color:${wdFg};padding:4px;display:flex;flex-direction:column;align-items:center;justify-content:center;"><span style="display:flex;align-items:baseline;gap:3px;"><span class="mono" style="font-size:${pFs};font-weight:800;">WD</span><span style="font-size:${gFs};font-weight:800;line-height:1;">${xmlEsc(wdG)}</span></span>${subWdHtml}</span>`
        : `<span style="width:${cellW}px;flex:0 0 ${cellW}px;height:${cellH}px;background:${wdBg};color:${wdFg};display:flex;align-items:center;justify-content:center;gap:2px;font-size:${gFs};font-weight:800;white-space:nowrap;"><span class="mono" style="font-size:${pFs};">WD</span>${xmlEsc(wdG)}</span>`;
    const topWe =
      size === 'hero'
        ? `<span style="width:${cellW}px;flex:0 0 ${cellW}px;background:${weBg};color:${weFg};border-left:1.5px solid ${keyline};padding:4px;display:flex;flex-direction:column;align-items:center;justify-content:center;"><span style="display:flex;align-items:baseline;gap:3px;"><span class="mono" style="font-size:${pFs};font-weight:800;">WE</span><span style="font-size:${gFs};font-weight:800;line-height:1;">${xmlEsc(weG)}</span></span>${subWeHtml}</span>`
        : `<span style="width:${cellW}px;flex:0 0 ${cellW}px;height:${cellH}px;background:${weBg};color:${weFg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;gap:2px;font-size:${gFs};font-weight:800;white-space:nowrap;"><span class="mono" style="font-size:${pFs};">WE</span>${xmlEsc(weG)}</span>`;

    return (
      `<span ${a11yAttrs} style="display:inline-flex;flex-direction:column;align-items:center;flex-shrink:0;">` +
      `<span class="stamp" style="display:inline-flex;align-items:stretch;border:1.5px solid ${keyline};overflow:hidden;">${topWd}${topWe}</span>` +
      `<span style="width:${tabW}px;height:${tabH}px;background:${logoBoxBg};border:1.5px solid ${keyline};border-top:none;` +
      `border-radius:0 0 3px 3px;margin-top:-1.5px;display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
      `</span>`
    );
  }

  // Horizontal lockups: lockup === "none" | "right"
  let h = 22;
  let wCell = 48;
  let wLogo = 24;
  let gsz = 17;
  let gFs = '10.5px';
  let pFs = '7.5px';
  let wCond = matchPairWidth ? 96 : 66;
  let cGFs = '11px';
  let cPFs = '7.5px';

  if (size === 'micro') {
    h = 19;
    wCell = 34;
    wLogo = 19;
    gsz = 13;
    gFs = '9.5px';
    pFs = '6.5px';
    wCond = matchPairWidth ? 68 : 54;
    cGFs = '9.5px';
    cPFs = '6.2px';
  } else if (size === 'standard') {
    h = 28;
    wCell = 56;
    wLogo = 30;
    gsz = 21;
    gFs = '12px';
    pFs = '8.5px';
    wCond = matchPairWidth ? 112 : 78;
    cGFs = '13px';
    cPFs = '8.5px';
  }

  const logoCell =
    lockup === 'right' && wLogo > 0
      ? `<span style="width:${wLogo}px;flex:0 0 ${wLogo}px;background:${logoBoxBg};` +
        `border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${waitgradeGlyphSvg(gsz, glyphOnDark)}</span>`
      : '';

  if (isCondensed) {
    return (
      `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${h}px;` +
      `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:${wdBg};">` +
      `<span style="width:${wCond}px;flex:0 0 ${wCond}px;background:${wdBg};color:${wdFg};` +
      `font-size:${cGFs};font-weight:800;display:flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${cPFs};font-weight:800;letter-spacing:0.4px;">DAILY</span>${xmlEsc(wdG)}</span>` +
      `${logoCell}</span>`
    );
  }

  return (
    `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${h}px;` +
    `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:#FFFFFF;">` +
    `<span style="width:${wCell}px;flex:0 0 ${wCell}px;background:${wdBg};color:${wdFg};` +
    `font-size:${gFs};font-weight:800;display:flex;align-items:center;justify-content:center;gap:2px;white-space:nowrap;">` +
    `<span class="mono" style="font-size:${pFs};">WD</span>${xmlEsc(wdG)}</span>` +
    `<span style="width:${wCell}px;flex:0 0 ${wCell}px;background:${weBg};color:${weFg};` +
    `border-left:1.5px solid ${keyline};font-size:${gFs};font-weight:800;display:flex;align-items:center;justify-content:center;gap:2px;white-space:nowrap;">` +
    `<span class="mono" style="font-size:${pFs};">WE</span>${xmlEsc(weG)}</span>` +
    `${logoCell}</span>`
  );
}

/**
 * Pure standalone valid XML SVG renderer powering /badge/*.svg endpoints and live embeds.
 */
export function renderBadgeSvg(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? true;
  const fixedWidth = (opts.width ?? 'fixed') === 'fixed';
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';
  const uid = opts.uid
    ? safeId(opts.uid)
    : defaultUid(wdG, weG, lockup, size, opts.surface ?? 'light');

  const keyline = darkSurface ? '#FFFFFF' : '#0B0D10';
  const logoBoxBg = darkSurface ? '#FFFFFF' : '#0B0D10';
  const glyphOnDark = !darkSurface;
  const isCondensed = Boolean(condense && wdG === weG && wdG !== '—');

  const hatchId = `hatch_${uid}`;
  const clipId = `clip_${uid}`;
  const hatchBg = darkSurface ? '#1E293B' : '#F1F5F9';
  const hatchLine = darkSurface ? '#334155' : '#CBD5E1';

  const svgFill = (g: string): {fill: string; fg: string} => {
    const base = baseGradeKey(g);
    if (base === '—') {
      return {
        fill: `url(#${hatchId})`,
        fg: darkSurface ? '#E2E8F0' : '#0F172A',
      };
    }
    return {fill: GRADE_META[base].bg, fg: GRADE_META[base].fg};
  };

  const wdC = svgFill(wdG);
  const weC = svgFill(weG);

  const sansFont =
    'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
  const monoFont = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';
  const fmtGradeText = (g: string) => (g === '—' ? 'No service' : g);
  const titleText = isCondensed
    ? `WaitGrade Daily ${fmtGradeText(wdG)}`
    : `WaitGrade Weekday ${fmtGradeText(wdG)}, Weekend ${fmtGradeText(weG)}`;

  const hatchPattern =
    `<pattern id="${hatchId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
    `<rect width="6" height="6" fill="${hatchBg}"/>` +
    `<line x1="0" y1="0" x2="0" y2="6" stroke="${hatchLine}" stroke-width="2"/>` +
    `</pattern>`;

  // ---- LOCKUP C: STACKED RIGHT ----
  if (lockup === 'stack_right') {
    const hasSub = Boolean(wdSub || weSub);
    const isStd = size === 'standard';
    const leftW = isStd ? (hasSub ? 104 : 72) : hasSub ? 92 : 60;
    const logoW = isStd ? 48 : 38;
    const totalW = leftW + logoW;
    const totalH = isStd ? 51 : 41;
    const rowH = totalH / 2;
    const gsz = isStd ? 28 : 23;
    const pFs = isStd ? 8 : 7;
    const gFs = isStd ? 12 : 10;
    const sFs = isStd ? 9 : 8;
    const cPFs = isStd ? 8 : 7;
    const cGFs = isStd ? 17 : 14;
    const glyphX = leftW + (logoW - gsz) / 2;
    const glyphY = (totalH - gsz) / 2;
    const subTxt =
      wdSub && (!weSub || wdSub === weSub)
        ? wdSub
        : wdSub && weSub
          ? `${wdSub}/${weSub}`
          : wdSub || weSub;
    const condSubSvg = subTxt
      ? `<tspan font-family="${monoFont}" font-size="${sFs}" font-weight="700"> ${xmlEsc(subTxt)}</tspan>`
      : '';
    const wdSubSvg = wdSub
      ? `<tspan font-family="${monoFont}" font-size="${sFs}" font-weight="600"> ${xmlEsc(wdSub)}</tspan>`
      : '';
    const weSubSvg = weSub
      ? `<tspan font-family="${monoFont}" font-size="${sFs}" font-weight="600"> ${xmlEsc(weSub)}</tspan>`
      : '';

    const innerBody = isCondensed
      ? `<rect x="0" y="0" width="${leftW}" height="${totalH}" fill="${wdC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${logoW}" height="${totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${isStd ? 17 : 14}" font-family="${monoFont}" font-size="${cPFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle" letter-spacing="0.6">DAILY</text>` +
        `<text x="${leftW / 2}" y="${isStd ? 38 : 31}" font-family="${sansFont}" font-size="${cGFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle">${xmlEsc(wdG)}${condSubSvg}</text>` +
        waitgradeGlyphInner(gsz, glyphX, glyphY, glyphOnDark)
      : `<rect x="0" y="0" width="${leftW}" height="${rowH}" fill="${wdC.fill}"/>` +
        `<rect x="0" y="${rowH}" width="${leftW}" height="${rowH}" fill="${weC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${logoW}" height="${totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="0" y1="${rowH}" x2="${leftW}" y2="${rowH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${rowH / 2 + gFs * 0.36}" text-anchor="middle" fill="${wdC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
        `<tspan font-family="${monoFont}" font-size="${pFs}">WD </tspan>${xmlEsc(wdG)}${wdSubSvg}</text>` +
        `<text x="${leftW / 2}" y="${rowH + rowH / 2 + gFs * 0.36}" text-anchor="middle" fill="${weC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
        `<tspan font-family="${monoFont}" font-size="${pFs}">WE </tspan>${xmlEsc(weG)}${weSubSvg}</text>` +
        waitgradeGlyphInner(gsz, glyphX, glyphY, glyphOnDark);

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" role="img" aria-label="${xmlEsc(titleText)}">` +
      `<title>${xmlEsc(titleText)}</title>` +
      `<defs>${hatchPattern}<clipPath id="${clipId}"><rect x="0.75" y="0.75" width="${totalW - 1.5}" height="${totalH - 1.5}" rx="3"/></clipPath></defs>` +
      `<g clip-path="url(#${clipId})">${innerBody}</g>` +
      `<rect x="0.75" y="0.75" width="${totalW - 1.5}" height="${totalH - 1.5}" rx="3" fill="none" stroke="${keyline}" stroke-width="1.5"/>` +
      `</svg>`
    );
  }

  // ---- LOCKUP B: LOGO BOTTOM-CENTER ----
  if (lockup === 'bottom') {
    let cellW = 48;
    let cellH = 22;
    let pFs = 7;
    let gFs = 10.5;
    let tabW = 22;
    let tabH = 14;
    let gsz = 10;
    let slimCondW = 68;
    if (size === 'hero') {
      cellW = 88;
      cellH = 50;
      pFs = 8.5;
      gFs = 22;
      tabW = 32;
      tabH = 18;
      gsz = 13;
      slimCondW = 124;
    } else if (size === 'standard') {
      cellW = 58;
      cellH = 30;
      pFs = 7.5;
      gFs = 12;
      tabW = 26;
      tabH = 15;
      gsz = 11;
      slimCondW = 84;
    }
    const topW = isCondensed ? (fixedWidth ? cellW * 2 : slimCondW) : cellW * 2;
    const totalH = cellH + tabH;
    const tabX = (topW - tabW) / 2;
    const glyphX = (topW - gsz) / 2;
    const glyphY = cellH + (tabH - gsz) / 2;

    const topCells = isCondensed
      ? `<rect x="0" y="0" width="${topW}" height="${cellH}" fill="${wdC.fill}"/>` +
        `<text x="${topW / 2}" y="${cellH / 2 + gFs * 0.36}" text-anchor="middle" fill="${wdC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
        `<tspan font-family="${monoFont}" font-size="${pFs}" font-weight="800">DAILY </tspan>${xmlEsc(wdG)}</text>`
      : `<rect x="0" y="0" width="${cellW}" height="${cellH}" fill="${wdC.fill}"/>` +
        `<rect x="${cellW}" y="0" width="${cellW}" height="${cellH}" fill="${weC.fill}"/>` +
        `<line x1="${cellW}" y1="0" x2="${cellW}" y2="${cellH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${cellW / 2}" y="${cellH / 2 + gFs * 0.36}" text-anchor="middle" fill="${wdC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
        `<tspan font-family="${monoFont}" font-size="${pFs}">WD </tspan>${xmlEsc(wdG)}</text>` +
        `<text x="${cellW + cellW / 2}" y="${cellH / 2 + gFs * 0.36}" text-anchor="middle" fill="${weC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
        `<tspan font-family="${monoFont}" font-size="${pFs}">WE </tspan>${xmlEsc(weG)}</text>`;

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${topW}" height="${totalH}" viewBox="0 0 ${topW} ${totalH}" role="img" aria-label="${xmlEsc(titleText)}">` +
      `<title>${xmlEsc(titleText)}</title>` +
      `<defs>${hatchPattern}<clipPath id="${clipId}"><rect x="0.75" y="0.75" width="${topW - 1.5}" height="${cellH - 1.5}" rx="3"/></clipPath></defs>` +
      `<g clip-path="url(#${clipId})">${topCells}</g>` +
      `<rect x="0.75" y="0.75" width="${topW - 1.5}" height="${cellH - 1.5}" rx="3" fill="none" stroke="${keyline}" stroke-width="1.5"/>` +
      `<rect x="${tabX}" y="${cellH - 0.75}" width="${tabW}" height="${tabH}" rx="2.5" fill="${logoBoxBg}" stroke="${keyline}" stroke-width="1.5"/>` +
      waitgradeGlyphInner(gsz, glyphX, glyphY, glyphOnDark) +
      `</svg>`
    );
  }

  // ---- HORIZONTAL LOCKUPS: none | right ----
  let h = 22;
  let wCell = 49.5;
  let wLogo = 24;
  let gsz = 17;
  let gFs = 10.5;
  let pFs = 7.5;
  let slimCondW = 69;
  let cGFs = 11;
  let cPFs = 7.5;

  if (size === 'micro') {
    h = 19;
    wCell = 35.5;
    wLogo = 19;
    gsz = 13;
    gFs = 9.5;
    pFs = 6.5;
    slimCondW = 56;
    cGFs = 9.5;
    cPFs = 6.2;
  } else if (size === 'standard') {
    h = 28;
    wCell = 57.5;
    wLogo = 30;
    gsz = 21;
    gFs = 12;
    pFs = 8.5;
    slimCondW = 82;
    cGFs = 13;
    cPFs = 8.5;
  }

  const hasLogo = lockup === 'right' && wLogo > 0;
  const effLogoW = hasLogo ? wLogo : 0;
  const wMain = isCondensed ? (fixedWidth ? wCell * 2 : slimCondW) : wCell * 2;
  const totalW = wMain + effLogoW;

  const mainSvg = isCondensed
    ? `<rect x="0" y="0" width="${wMain}" height="${h}" fill="${wdC.fill}"/>` +
      `<text x="${wMain / 2}" y="${h / 2 + cGFs * 0.35}" text-anchor="middle" fill="${wdC.fg}" font-family="${sansFont}" font-size="${cGFs}" font-weight="800">` +
      `<tspan font-family="${monoFont}" font-size="${cPFs}" font-weight="800">DAILY </tspan>${xmlEsc(wdG)}</text>`
    : `<rect x="0" y="0" width="${wCell}" height="${h}" fill="${wdC.fill}"/>` +
      `<rect x="${wCell}" y="0" width="${wCell}" height="${h}" fill="${weC.fill}"/>` +
      `<line x1="${wCell}" y1="0" x2="${wCell}" y2="${h}" stroke="${keyline}" stroke-width="1.5"/>` +
      `<text x="${wCell / 2}" y="${h / 2 + gFs * 0.35}" text-anchor="middle" fill="${wdC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
      `<tspan font-family="${monoFont}" font-size="${pFs}">WD </tspan>${xmlEsc(wdG)}</text>` +
      `<text x="${wCell + wCell / 2}" y="${h / 2 + gFs * 0.35}" text-anchor="middle" fill="${weC.fg}" font-family="${sansFont}" font-size="${gFs}" font-weight="800">` +
      `<tspan font-family="${monoFont}" font-size="${pFs}">WE </tspan>${xmlEsc(weG)}</text>`;

  const logoSvg = hasLogo
    ? `<rect x="${wMain}" y="0" width="${effLogoW}" height="${h}" fill="${logoBoxBg}"/>` +
      `<line x1="${wMain}" y1="0" x2="${wMain}" y2="${h}" stroke="${keyline}" stroke-width="1.5"/>` +
      waitgradeGlyphInner(
        gsz,
        wMain + (effLogoW - gsz) / 2,
        (h - gsz) / 2,
        glyphOnDark,
      )
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${h}" viewBox="0 0 ${totalW} ${h}" role="img" aria-label="${xmlEsc(titleText)}">` +
    `<title>${xmlEsc(titleText)}</title>` +
    `<defs>${hatchPattern}<clipPath id="${clipId}"><rect x="0.75" y="0.75" width="${totalW - 1.5}" height="${h - 1.5}" rx="3"/></clipPath></defs>` +
    `<g clip-path="url(#${clipId})">${mainSvg}${logoSvg}</g>` +
    `<rect x="0.75" y="0.75" width="${totalW - 1.5}" height="${h - 1.5}" rx="3" fill="none" stroke="${keyline}" stroke-width="1.5"/>` +
    `</svg>`
  );
}
