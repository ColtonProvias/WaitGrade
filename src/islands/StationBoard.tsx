import { useMemo, useState } from "preact/hooks";
import type { StationHubSnapshot } from "../core/types.js";
import { renderBadgeHtml } from "../design-system/badge.js";
import { fmtDur, fmtKm } from "../design-system/tokens.js";

export interface StationBoardProps {
  station: StationHubSnapshot;
  indexedStationSlugs: readonly string[];
}

export default function StationBoard({ station, indexedStationSlugs }: StationBoardProps) {
  const [search, setSearch] = useState("");
  const [activeService, setActiveService] = useState("ALL");

  const indexedSet = useMemo(() => new Set(indexedStationSlugs), [indexedStationSlugs]);
  const q = search.trim().toLowerCase();

  const filtered = useMemo(() => {
    return station.destinations.filter((row) => {
      if (activeService !== "ALL") {
        if (row.operatorSlug.toLowerCase() !== activeService.toLowerCase()) return false;
      }
      if (!q) return true;
      return (
        row.destName.toLowerCase().includes(q) ||
        row.operator.toLowerCase().includes(q) ||
        (row.routeLabel ?? "").toLowerCase().includes(q)
      );
    });
  }, [station.destinations, activeService, q]);

  const waitWord = (g: string) => {
    if (g === "—") return "0 trains";
    const clean = g.replace("★", "");
    if (clean === "A") return "Just show up";
    if (clean === "B") return "Short wait";
    if (clean === "C") return "Dependable";
    if (clean === "D") return "Check times";
    return "Plan ahead";
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {/* Filter Controls */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
        <input
          type="search"
          aria-label={`Filter destinations from ${station.name}`}
          placeholder="Filter destinations..."
          value={search}
          onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
          style={{
            flex: "1 1 220px",
            background: "#FFFFFF",
            border: "1px solid #CBD5E1",
            borderRadius: "8px",
            padding: "8px 12px",
            fontSize: "13px",
            outline: "none",
          }}
        />
        {station.services.length > 1 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            <button
              type="button"
              onClick={() => setActiveService("ALL")}
              style={{
                padding: "6px 12px",
                borderRadius: "999px",
                fontSize: "12px",
                fontWeight: activeService === "ALL" ? 700 : 500,
                background: activeService === "ALL" ? "#0B0D10" : "#FFFFFF",
                color: activeService === "ALL" ? "#FFFFFF" : "#334155",
                border: activeService === "ALL" ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                cursor: "pointer",
              }}
            >
              All services
            </button>
            {station.services.map((svc) => {
              const active = activeService === svc.slug;
              return (
                <button
                  key={svc.slug}
                  type="button"
                  onClick={() => setActiveService(svc.slug)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "999px",
                    fontSize: "12px",
                    fontWeight: active ? 700 : 500,
                    background: active ? "#0B0D10" : "#FFFFFF",
                    color: active ? "#FFFFFF" : "#334155",
                    border: active ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                    cursor: "pointer",
                  }}
                >
                  {svc.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Unified Destination List */}
      <div class="web-card" style={{ overflow: "hidden" }}>
        {filtered.length === 0 ? (
          <div style={{ padding: "24px", textAlign: "center", fontSize: "13.5px", color: "#64748B" }}>
            No matching destinations found.
          </div>
        ) : (
          filtered.map((row, idx) => {
            const tripKey = `${station.slug}/${row.destSlug}`;
            const hasTripPage = indexedSet.has(row.destSlug) && row.destSlug !== station.slug;
            const condenses = row.wdGrade === row.weGrade && row.wdGrade !== "—";
            const wdStr = row.wdHEff === null ? "0 weekday trains" : `~${Math.round(row.wdHEff)}m typ. weekday wait`;
            const metaLine = `${row.operator} · ${fmtKm(row.distanceKm)} · ${row.durMin ? `~${fmtDur(row.durMin)} ride · ` : ""}${row.wdGrade === "—" ? `Weekends only (~${Math.round(row.weHEff ?? 0)}m wait)` : row.weGrade === "—" ? "Weekdays only (0 weekend trains)" : `${wdStr} · ${waitWord(row.wdGrade)}`}`;

            const content = (
              <div
                style={{
                  padding: "15px 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "16px",
                  borderTop: idx > 0 ? "1px solid #F1F5F9" : "none",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "15.5px", fontWeight: 700, color: "#0B0D10" }}>
                      {row.destName}
                    </span>
                    {hasTripPage && (
                      <span style={{ fontSize: "12px", color: "#005EA5", fontWeight: 600 }}>→</span>
                    )}
                    {row.directWdGrade && row.directWdGrade !== row.wdGrade && (
                      <span
                        class="mono"
                        style={{
                          fontSize: "10.5px",
                          fontWeight: 700,
                          color: "#1E40AF",
                          background: "#EFF6FF",
                          padding: "1px 6px",
                          borderRadius: "4px",
                        }}
                      >
                        TIMED XFER (Direct {row.directWdGrade})
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "12.5px", color: "#64748B", marginTop: "3px" }}>
                    {metaLine}
                  </div>
                </div>
                <div
                  style={{ flexShrink: 0 }}
                  dangerouslySetInnerHTML={{
                    __html: renderBadgeHtml({
                      wd: row.wdGrade,
                      we: row.weGrade,
                      size: "compact",
                      lockup: "none",
                      condense: condenses,
                      width: "fixed",
                    }),
                  }}
                />
              </div>
            );

            return hasTripPage ? (
              <a key={`${row.destSlug}-${row.operatorSlug}`} href={`/trip/${tripKey}`} style={{ display: "block" }}>
                {content}
              </a>
            ) : (
              <div key={`${row.destSlug}-${row.operatorSlug}`}>{content}</div>
            );
          })
        )}
      </div>
    </div>
  );
}
