import { GRADE_META, xmlEsc } from "./tokens.js";

export function riderFooterHtml(wide = false, extraNote = ""): string {
  const grades = ["A", "B", "C", "D", "F"] as const;
  const chips: string[] = grades.map((g) => {
    const c = GRADE_META[g];
    const txt = wide
      ? `<b>${c.word}</b> (${c.feel.toLowerCase()})`
      : `<b>${c.word}</b>`;
    return (
      `<span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap;">` +
      `<span style="width:13px;height:13px;border-radius:2px;background:${c.bg};color:${c.fg};` +
      `border:1px solid #0B0D10;font-size:9px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">${g}</span>` +
      `${txt}</span>`
    );
  });

  const noSvcTxt = wide ? "<b>No service</b> (0 trains)" : "<b>No service</b>";
  chips.push(
    `<span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap;">` +
      `<span style="width:13px;height:13px;border-radius:2px;background:repeating-linear-gradient(-45deg, #F1F5F9, #F1F5F9 2px, #CBD5E1 2px, #CBD5E1 3.5px);` +
      `color:#0F172A;border:1px solid #0B0D10;font-size:9px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">—</span>` +
      `${noSvcTxt}</span>`,
  );

  const extra = extraNote ? ` · ${xmlEsc(extraNote)}` : "";
  const noteLine =
    `Grades reflect typical waits across the day, adjusted for trip distance—longer trips allow slightly longer waits. ` +
    `WD = Weekday · WE = Weekend · DAILY = Same both${wide ? " · ★ = 24/7" : ""}${extra}`;

  return (
    `<div style="background:#F8FAFC;border-top:1.5px solid #0B0D10;padding:6px 12px;">` +
    `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:${wide ? "10px" : "8.8px"};color:#0B0D10;margin-bottom:2.5px;">` +
    `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:${wide ? "13px" : "8px"};">${chips.join("")}</div>` +
    `<span class="mono" style="font-size:8.5px;font-weight:700;color:#475569;">WAITGRADE.ORG</span>` +
    `</div>` +
    `<div style="font-size:${wide ? "9.5px" : "8.4px"};color:#475569;line-height:1.3;">${noteLine}</div>` +
    `</div>`
  );
}
