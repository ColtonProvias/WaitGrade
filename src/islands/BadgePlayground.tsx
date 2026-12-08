import { useMemo, useState } from "preact/hooks";
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeWidthMode,
  renderBadgeSvg,
} from "../design-system/badge.js";

const GRADE_OPTIONS = ["A", "B", "C", "D", "F", "A★", "B★", "C★", "D★", "—"];

const SURFACE_SWATCHES = [
  { id: "light", label: "Daylight Card (#FFFFFF)", bg: "#FFFFFF", fg: "#0B0D10", surface: "light" as const },
  { id: "dark", label: "Dark LED PID (#0B0D10)", bg: "#0B0D10", fg: "#FFFFFF", surface: "dark" as const },
  { id: "red", label: "Agency Red (#B91C1C)", bg: "#B91C1C", fg: "#FFFFFF", surface: "dark" as const },
  { id: "navy", label: "Agency Navy (#0039A6)", bg: "#0039A6", fg: "#FFFFFF", surface: "dark" as const },
  { id: "green", label: "Metro Green (#007A3D)", bg: "#007A3D", fg: "#FFFFFF", surface: "dark" as const },
  { id: "yellow", label: "Safety Yellow (#FACC15)", bg: "#FACC15", fg: "#0B0D10", surface: "light" as const },
];

export default function BadgePlayground() {
  const [wd, setWd] = useState("B");
  const [we, setWe] = useState("C");
  const [lockup, setLockup] = useState<BadgeLockup>("right");
  const [size, setSize] = useState<BadgeSize>("standard");
  const [condense, setCondense] = useState(true);
  const [widthMode, setWidthMode] = useState<BadgeWidthMode>("fixed");
  const [swatchId, setSwatchId] = useState("light");
  const [copied, setCopied] = useState<string | null>(null);

  const swatch = SURFACE_SWATCHES.find((s) => s.id === swatchId) ?? SURFACE_SWATCHES[0];

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd,
        we,
        lockup,
        size,
        surface: swatch.surface,
        condense,
        width: widthMode,
        uid: "playground",
      }),
    [wd, we, lockup, size, swatch.surface, condense, widthMode],
  );

  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      wd,
      we,
      lockup,
      size,
      surface: swatch.surface,
      condense: condense ? "1" : "0",
      width: widthMode,
    });
    return `/badge/custom.svg?${params.toString()}`;
  }, [wd, we, lockup, size, swatch.surface, condense, widthMode]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied(label);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <div class="web-card" style={{ padding: "20px" }}>
        <div
          class="grid-3col"
          style={{ marginBottom: "16px", alignItems: "end" }}
        >
          <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            WEEKDAY (WD)
            <select
              value={wd}
              onChange={(e) => setWd((e.target as HTMLSelectElement).value)}
              style={{
                width: "100%",
                marginTop: "5px",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#FFFFFF",
                fontWeight: 700,
              }}
            >
              {GRADE_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g === "—" ? "— (No service)" : g}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            WEEKEND (WE)
            <select
              value={we}
              onChange={(e) => setWe((e.target as HTMLSelectElement).value)}
              style={{
                width: "100%",
                marginTop: "5px",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#FFFFFF",
                fontWeight: 700,
              }}
            >
              {GRADE_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g === "—" ? "— (No service)" : g}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            LOCKUP PLACEMENT
            <select
              value={lockup}
              onChange={(e) => setLockup((e.target as HTMLSelectElement).value as BadgeLockup)}
              style={{
                width: "100%",
                marginTop: "5px",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#FFFFFF",
                fontWeight: 700,
              }}
            >
              <option value="right">Lockup A — Logo Right</option>
              <option value="bottom">Lockup B — Bottom Tab</option>
              <option value="stack_right">Lockup C — Stack + Right</option>
              <option value="none">Base Atom (No Mark)</option>
            </select>
          </label>
        </div>

        <div class="grid-3col" style={{ marginBottom: "18px", alignItems: "center" }}>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            SIZE
            <select
              value={size}
              onChange={(e) => setSize((e.target as HTMLSelectElement).value as BadgeSize)}
              style={{
                width: "100%",
                marginTop: "5px",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#FFFFFF",
                fontWeight: 700,
              }}
            >
              <option value="micro">Micro (table row)</option>
              <option value="compact">Compact (123×22 / LED)</option>
              <option value="standard">Standard (hero / placard)</option>
              <option value="hero">Hero (Lockup B large)</option>
            </select>
          </label>

          <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
            WIDTH ALIGNMENT
            <select
              value={widthMode}
              onChange={(e) => setWidthMode((e.target as HTMLSelectElement).value as BadgeWidthMode)}
              style={{
                width: "100%",
                marginTop: "5px",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#FFFFFF",
                fontWeight: 700,
              }}
            >
              <option value="fixed">Fixed column (123px / matches WD|WE)</option>
              <option value="slim">Slim standalone DAILY (93px)</option>
            </select>
          </label>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              fontSize: "13px",
              fontWeight: 600,
              color: "#0B0D10",
              paddingTop: "18px",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={condense}
              onChange={(e) => setCondense((e.target as HTMLInputElement).checked)}
            />
            Condense to <code>DAILY</code> when WD == WE
          </label>
        </div>

        {/* Surface Swatch Picker */}
        <div style={{ marginBottom: "14px" }}>
          <div style={{ fontSize: "11.5px", fontWeight: 700, color: "#64748B", marginBottom: "7px" }}>
            SURFACE CONTRAST &amp; PROTECTIVE KEYLINE TEST
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
            {SURFACE_SWATCHES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSwatchId(s.id)}
                style={{
                  padding: "6px 11px",
                  borderRadius: "8px",
                  border: swatchId === s.id ? "2px solid #0B0D10" : "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  fontSize: "12px",
                  fontWeight: swatchId === s.id ? 700 : 500,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <span
                  style={{
                    width: "12px",
                    height: "12px",
                    borderRadius: "3px",
                    background: s.bg,
                    border: "1px solid #94A3B8",
                    display: "inline-block",
                  }}
                />
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Live Rendered Surface Preview */}
        <div
          style={{
            background: swatch.bg,
            color: swatch.fg,
            border: "1px solid #CBD5E1",
            borderRadius: "10px",
            padding: "28px 20px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "12px",
          }}
        >
          <div dangerouslySetInnerHTML={{ __html: svgMarkup }} />
          <div class="mono" style={{ fontSize: "11px", opacity: 0.8 }}>
            {wd === we && wd !== "—" && condense
              ? `Condensed DAILY ${wd} · protective ${swatch.surface === "dark" ? "#FFFFFF" : "#0B0D10"} 1.5px keyline`
              : `Split WD ${wd} | WE ${we} · protective ${swatch.surface === "dark" ? "#FFFFFF" : "#0B0D10"} 1.5px keyline`}
          </div>
        </div>
      </div>

      {/* Embed Snippet Card */}
      <div class="web-card" style={{ padding: "18px 20px" }}>
        <div style={{ fontSize: "14px", fontWeight: 800, marginBottom: "10px" }}>
          Live Edge-Cached SVG Embed Code
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              background: "#F8FAFC",
              border: "1px solid #E2E8F0",
              borderRadius: "8px",
              padding: "9px 12px",
            }}
          >
            <code class="mono" style={{ fontSize: "12px", overflowX: "auto", whiteSpace: "nowrap" }}>
              {`https://waitgrade.org${queryUrl}`}
            </code>
            <button
              type="button"
              onClick={() => copyText("url", `https://waitgrade.org${queryUrl}`)}
              style={{
                background: "#FFFFFF",
                border: "1px solid #CBD5E1",
                borderRadius: "6px",
                padding: "4px 10px",
                fontSize: "11.5px",
                fontWeight: 700,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              {copied === "url" ? "Copied" : "Copy URL"}
            </button>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              background: "#F8FAFC",
              border: "1px solid #E2E8F0",
              borderRadius: "8px",
              padding: "9px 12px",
            }}
          >
            <code class="mono" style={{ fontSize: "12px", overflowX: "auto", whiteSpace: "nowrap" }}>
              {`<img src="https://waitgrade.org${queryUrl}" alt="WaitGrade ${wd}/${we}" />`}
            </code>
            <button
              type="button"
              onClick={() =>
                copyText(
                  "html",
                  `<img src="https://waitgrade.org${queryUrl}" alt="WaitGrade ${wd}/${we}" />`,
                )
              }
              style={{
                background: "#FFFFFF",
                border: "1px solid #CBD5E1",
                borderRadius: "6px",
                padding: "4px 10px",
                fontSize: "11.5px",
                fontWeight: 700,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              {copied === "html" ? "Copied" : "Copy HTML"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
