import { useEffect, useMemo, useState } from "preact/hooks";
import type { SiteIndex } from "../core/types.js";
import { renderBadgeHtml } from "../design-system/badge.js";
import { modePillHtml } from "../design-system/icons.js";

export interface ExploreDirectoryProps {
  index: SiteIndex;
  totalStationCount?: number;
}

export default function ExploreDirectory({ index, totalStationCount }: ExploreDirectoryProps) {
  const [liveIndex, setLiveIndex] = useState<SiteIndex>(index);
  const [query, setQuery] = useState("");
  const [modeFilter, setModeFilter] = useState("ALL");
  const [regionFilter, setRegionFilter] = useState("ALL");
  const [visibleCount, setVisibleCount] = useState(48);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;
    fetch("/data/v1/index.json")
      .then((res) => (res.ok ? (res.json() as Promise<SiteIndex>) : null))
      .then((payload) => {
        if (active && payload?.stations?.length) {
          setLiveIndex(payload);
        }
      })
      .catch(() => {
        // Keep SSR featured stations if offline
      });
    return () => {
      active = false;
    };
  }, []);

  const q = query.trim().toLowerCase();

  const matchesRegion = (r?: string) => {
    if (regionFilter === "ALL") return true;
    if (regionFilter === "national") return r === "national" || r === "international" || !r;
    return r === regionFilter;
  };

  const filteredStations = useMemo(() => {
    return liveIndex.stations.filter((st) => {
      if (!matchesRegion(st.region)) return false;
      if (modeFilter !== "ALL") {
        if (modeFilter === "RAIL") {
          if (!st.modes.some((m) => m === "RAIL" || m === "HSR")) return false;
        } else if (!st.modes.includes(modeFilter as never)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        st.name.toLowerCase().includes(q) ||
        st.location.toLowerCase().includes(q) ||
        st.services.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [liveIndex.stations, q, modeFilter, regionFilter]);

  const filteredTrips = useMemo(() => {
    const inRegion = liveIndex.featuredTrips.filter((t) => matchesRegion(t.region));
    if (!q) {
      const tiered = inRegion.filter((t) => t.hasTiers);
      return (tiered.length > 0 ? tiered : inRegion).slice(0, 6);
    }
    return inRegion
      .filter(
        (t) =>
          t.originName.toLowerCase().includes(q) ||
          t.destName.toLowerCase().includes(q) ||
          t.operators.some((o) => o.toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [liveIndex.featuredTrips, q, regionFilter]);

  const regionTabs = [
    { id: "ALL", label: "All Regions" },
    { id: "nyc", label: "NYC" },
    { id: "chicago", label: "Chicago" },
    { id: "bay-area", label: "Bay Area" },
    { id: "national", label: "National & HSR" },
  ];

  const modeTabs = [
    { id: "ALL", label: "All modes" },
    { id: "METRO", label: "Subway / Metro" },
    { id: "RAIL", label: "Commuter & Rail" },
    { id: "LRT", label: "Light Rail" },
    { id: "BRT", label: "BRT / Bus" },
  ];

  const totalCountLabel =
    liveIndex.stations.length > index.stations.length
      ? liveIndex.stations.length
      : (totalStationCount ?? liveIndex.stations.length);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* Search, Region & Mode Filters */}
      <div class="web-card" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }} role="group" aria-label="Filter by region">
          {regionTabs.map((reg) => {
            const active = regionFilter === reg.id;
            return (
              <button
                key={reg.id}
                type="button"
                data-region={reg.id}
                onClick={() => {
                  setRegionFilter(reg.id);
                  setVisibleCount(48);
                }}
                style={{
                  padding: "6px 13px",
                  borderRadius: "999px",
                  border: active ? "1.5px solid #005EA5" : "1px solid #CBD5E1",
                  background: active ? "#EFF6FF" : "#FFFFFF",
                  color: active ? "#005EA5" : "#334155",
                  fontSize: "12.5px",
                  fontWeight: active ? 800 : 600,
                  cursor: "pointer",
                }}
              >
                {reg.label}
              </button>
            );
          })}
        </div>

        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
          <input
            type="search"
            aria-label="Search stations, cities, or transit agencies"
            placeholder="Search station, city, or service (e.g., Grand Central, Clark/Lake, Millbrae, LIRR)..."
            value={query}
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setVisibleCount(48);
            }}
            style={{
              flex: "1 1 260px",
              padding: "9px 12px",
              borderRadius: "8px",
              border: "1px solid #CBD5E1",
              fontSize: "13.5px",
              background: "#F8FAFC",
              outline: "none",
            }}
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            {modeTabs.map((tab) => {
              const active = modeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setModeFilter(tab.id);
                    setVisibleCount(48);
                  }}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "999px",
                    border: active ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                    background: active ? "#0B0D10" : "#FFFFFF",
                    color: active ? "#FFFFFF" : "#334155",
                    fontSize: "12px",
                    fontWeight: active ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Stations Grid */}
      <section>
        <div style={{ fontSize: "13px", fontWeight: 800, color: "#475569", marginBottom: "10px" }}>
          STATIONS &amp; INTERMODAL HUBS ({filteredStations.length.toLocaleString()}
          {regionFilter === "ALL" && modeFilter === "ALL" && !q && totalCountLabel > filteredStations.length
            ? ` of ${totalCountLabel.toLocaleString()}`
            : ""}
          )
        </div>
        <div class="grid-3col">
          {filteredStations.slice(0, visibleCount).map((st) => {
            const multiService = st.services.length >= 2;
            return (
              <a
                key={st.slug}
                href={`/station/${st.slug}`}
                class="web-card"
                style={{
                  padding: "16px 18px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: "10px",
                  borderColor: multiService ? "#94A3B8" : "#E2E8F0",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                    <div style={{ fontSize: "16px", fontWeight: 800, color: "#0B0D10" }}>{st.name}</div>
                    {multiService && (
                      <span class="mono" style={{ fontSize: "10px", fontWeight: 700, color: "#005EA5", background: "#EFF6FF", padding: "2px 6px", borderRadius: "4px" }}>
                        MULTI-SERVICE
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "12px", color: "#64748B", marginTop: "3px" }}>{st.location}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                    {st.modes.map((m) => (
                      <span key={m} dangerouslySetInnerHTML={{ __html: modePillHtml(m) }} />
                    ))}
                  </div>
                  <span style={{ fontSize: "12px", fontWeight: 600, color: "#005EA5" }}>
                    {st.destinationCount} trips →
                  </span>
                </div>
              </a>
            );
          })}
        </div>
        {filteredStations.length > visibleCount && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "14px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setVisibleCount((n) => n + 60)}
              style={{
                padding: "8px 14px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#FFFFFF",
                color: "#0B0D10",
                fontSize: "12.5px",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Show +{Math.min(60, filteredStations.length - visibleCount)} more ({filteredStations.length - visibleCount} remaining)
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(filteredStations.length)}
              style={{
                padding: "8px 14px",
                borderRadius: "8px",
                border: "1px solid #CBD5E1",
                background: "#F8FAFC",
                color: "#475569",
                fontSize: "12.5px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Show all ({filteredStations.length})
            </button>
          </div>
        )}
      </section>

      {/* Multi-Tier & Featured Trips */}
      {filteredTrips.length > 0 && (
        <section>
          <div style={{ fontSize: "13px", fontWeight: 800, color: "#475569", marginBottom: "10px" }}>
            {q || regionFilter !== "ALL" ? "FEATURED CORRIDORS IN VIEW" : "MULTI-TIER & INTER-CITY BENCHMARKS"}
          </div>
          <div class="grid-2col" style={{ gap: "12px" }}>
            {filteredTrips.map((t) => (
              <a
                key={t.tripSlug}
                href={`/trip/${t.tripSlug}`}
                class="web-card"
                style={{
                  padding: "14px 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: "14.5px", fontWeight: 800, color: "#0B0D10" }}>
                    {t.originName} → {t.destName}
                  </div>
                  <div style={{ fontSize: "12px", color: "#64748B", marginTop: "2px" }}>
                    {t.operators.join(" · ")} · {t.tier} ({Math.round(t.distanceKm)} km)
                    {t.hasTiers ? " · Fare tiers available" : ""}
                  </div>
                </div>
                <div
                  dangerouslySetInnerHTML={{
                    __html: renderBadgeHtml({
                      wd: t.wdGrade,
                      we: t.weGrade,
                      size: "compact",
                      lockup: "none",
                      condense: true,
                    }),
                  }}
                />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
