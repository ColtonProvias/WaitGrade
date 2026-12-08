import { useEffect, useMemo, useState } from "preact/hooks";
import type { ServiceTierEvaluation, TripSnapshot } from "../core/types.js";
import { renderBadgeHtml } from "../design-system/badge.js";
import { riderScheduleBarSvg } from "../design-system/schedule-bar.js";
import {
  MODE_COLORS,
  convenienceHeadline,
  fmtDur,
  gradeToken,
  transitFirstLast,
} from "../design-system/tokens.js";
import TripLookup, { type LookupStationOption, type LookupTripPair } from "./TripLookup.tsx";

export interface TripTierViewProps {
  trip: TripSnapshot;
  stations: readonly LookupStationOption[];
  trips: readonly LookupTripPair[];
}

export default function TripTierView({ trip, stations, trips }: TripTierViewProps) {
  const [selectedSlug, setSelectedSlug] = useState("combined");
  const [schedDay, setSchedDay] = useState<"weekday" | "sunday">("weekday");

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get("service")?.toLowerCase();
    if (param && trip.tiers.some((t) => t.slug.toLowerCase() === param)) {
      setSelectedSlug(param);
    }
  }, [trip.tiers]);

  const activeTier: ServiceTierEvaluation = useMemo(() => {
    if (selectedSlug === "combined") return trip.combined;
    return trip.tiers.find((t) => t.slug === selectedSlug) ?? trip.combined;
  }, [trip, selectedSlug]);

  const handleSelectTier = (slug: string) => {
    setSelectedSlug(slug);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (slug === "combined") {
        url.searchParams.delete("service");
      } else {
        url.searchParams.set("service", slug);
      }
      window.history.replaceState(null, "", url.toString());
    }
  };

  const sum = activeTier.summary;
  const wdDay = activeTier.weekday;
  const satDay = activeTier.saturday;
  const sunDay = activeTier.sunday;
  const weDay =
    (satDay.hEff ?? Number.POSITIVE_INFINITY) >= (sunDay.hEff ?? Number.POSITIVE_INFINITY)
      ? satDay
      : sunDay;
  const weSourceLabel =
    satDay.hEff === sunDay.hEff
      ? "Same Sat & Sun"
      : (sunDay.hEff ?? Number.POSITIVE_INFINITY) > (satDay.hEff ?? Number.POSITIVE_INFINITY)
        ? "Sunday sets weekend grade"
        : "Saturday sets weekend grade";

  const wdToken = gradeToken(sum.weekdayGrade);
  const weToken = gradeToken(sum.weekendGrade);
  const wdSpan = transitFirstLast(wdDay.departuresMod1440);
  const schedSource = schedDay === "weekday" ? wdDay : sunDay;
  const primaryMode = trip.modes[0] ?? "RAIL";
  const barColor = MODE_COLORS[primaryMode] ?? "#005EA5";

  const schedSvg = riderScheduleBarSvg(schedSource.departuresMod1440, {
    color: barColor,
    uid: `trip_${trip.originSlug}_${trip.destSlug}_${activeTier.slug}_${schedDay}`,
  });

  const hasTransferLift =
    activeTier.slug === "combined" &&
    (sum.directWeekdayGrade !== sum.weekdayGrade || sum.directWeekendGrade !== sum.weekendGrade);

  const badgeHtml = renderBadgeHtml({
    wd: sum.weekdayGrade,
    we: sum.weekendGrade,
    size: "standard",
    lockup: "right",
    condense: sum.condenseDaily,
    width: "slim",
  });

  const allTierCards = [trip.combined, ...trip.tiers];

  return (
    <div>
      {/* Compact Inline Lookup Bar */}
      <div style={{ background: "#FFFFFF", borderBottom: "1px solid #E2E8F0", padding: "10px 20px" }}>
        <TripLookup
          stations={stations}
          trips={trips}
          initialOrigin={trip.originSlug}
          initialDest={trip.destSlug}
          variant="compact"
        />
      </div>

      <div style={{ padding: "28px 20px 36px" }}>
        <div class="container-narrow">
          {/* Route Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "14px", marginBottom: "18px" }}>
            <div>
              <div style={{ fontSize: "13px", fontWeight: 600, color: "#64748B", marginBottom: "4px" }}>
                {trip.tier} · {trip.distanceKm.toFixed(1)} km
                {wdDay.minDurMin ? ` · ~${fmtDur(wdDay.minDurMin)} ride` : ""} · Served by{" "}
                {trip.operators.join(" & ")}
              </div>
              <h1 style={{ fontSize: "clamp(24px, 4vw, 30px)", fontWeight: 800, letterSpacing: "-0.5px", color: "#0B0D10" }}>
                {trip.originName} → {trip.destName}
              </h1>
              {trip.dates?.weekday && (
                <div style={{ fontSize: "11.5px", color: "#94A3B8", fontWeight: 500, marginTop: "4px" }}>
                  Schedule snapshot: {trip.dates.weekday}
                  {trip.dates.sunday ? ` (Sun ${trip.dates.sunday})` : ""}
                </div>
              )}
            </div>
            <div dangerouslySetInnerHTML={{ __html: badgeHtml }} />
          </div>

          {/* Main Convenience Answer Card */}
          <div class="web-card" style={{ padding: "22px 24px", marginBottom: "20px" }}>
            <div style={{ fontSize: "17px", fontWeight: 700, color: "#0B0D10" }}>
              {convenienceHeadline(sum.weekdayGrade, sum.weekendGrade)}
            </div>

            {/* Service / Fare Tier Selector (if multi-tier) */}
            {trip.tiers.length > 0 && (
              <div style={{ marginTop: "14px" }}>
                <div style={{ fontSize: "11.5px", fontWeight: 700, color: "#64748B", marginBottom: "7px" }}>
                  Compare service &amp; fare tiers
                </div>
                <div class="grid-4col">
                  {allTierCards.map((tier) => {
                    const isActive = tier.slug === activeTier.slug;
                    const tierChip = renderBadgeHtml({
                      wd: tier.summary.weekdayGrade,
                      we: tier.summary.weekendGrade,
                      size: "micro",
                      lockup: "none",
                      condense: tier.summary.condenseDaily,
                      width: "slim",
                    });
                    return (
                      <button
                        key={tier.slug}
                        type="button"
                        onClick={() => handleSelectTier(tier.slug)}
                        style={{
                          textAlign: "left",
                          background: isActive ? "#F8FAFC" : "#FFFFFF",
                          border: isActive ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                          borderRadius: "10px",
                          padding: "10px 11px",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", marginBottom: "4px" }}>
                          <span style={{ fontSize: "13px", fontWeight: 800, color: "#0B0D10" }}>
                            {tier.name}
                          </span>
                          <span dangerouslySetInnerHTML={{ __html: tierChip }} />
                        </div>
                        <div style={{ fontSize: "11px", color: isActive ? "#334155" : "#64748B" }}>
                          {tier.tagline}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Weekday & Weekend Convenience Tiles */}
            <div class="grid-2col" style={{ marginTop: "16px" }}>
              <div
                style={{
                  background: wdToken.soft,
                  border: `1px solid ${wdToken.border}`,
                  borderRadius: "10px",
                  padding: "15px 18px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 700, letterSpacing: "0.4px", color: wdToken.softText }}>
                    WEEKDAYS
                  </span>
                  <span
                    class="mono"
                    style={{
                      background: wdToken.bg,
                      color: wdToken.fg,
                      border: "1.5px solid #0B0D10",
                      borderRadius: "4px",
                      padding: "2px 8px",
                      fontSize: "11px",
                      fontWeight: 800,
                    }}
                  >
                    WD {sum.weekdayGrade}
                  </span>
                </div>
                <div style={{ fontSize: "17px", fontWeight: 800, color: "#0B0D10" }}>
                  {sum.weekdayGrade === "—"
                    ? "No weekday trains"
                    : `${wdToken.word} · ~${sum.weekdayHEff?.toFixed(1)}m typical wait`}
                </div>
                <div style={{ fontSize: "12.5px", color: "#475569", marginTop: "3px" }}>
                  {sum.weekdayGrade === "—" ? (
                    "0 scheduled weekday departures"
                  ) : (
                    <>
                      {wdDay.minDurMin ? `~${fmtDur(wdDay.minDurMin)} ride · ` : ""}
                      {wdSpan ? (
                        <span class="mono">
                          {wdSpan[0]}–{wdSpan[1]}
                        </span>
                      ) : null}
                      {" "}({wdDay.countRaw} trips)
                    </>
                  )}
                </div>
              </div>

              <div
                style={{
                  background: weToken.soft,
                  border: `1px solid ${weToken.border}`,
                  borderRadius: "10px",
                  padding: "15px 18px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 700, letterSpacing: "0.4px", color: weToken.softText }}>
                    WEEKENDS
                  </span>
                  <span
                    class="mono"
                    style={{
                      background: weToken.bg,
                      color: weToken.fg,
                      border: "1.5px solid #0B0D10",
                      borderRadius: "4px",
                      padding: "2px 8px",
                      fontSize: "11px",
                      fontWeight: 800,
                    }}
                  >
                    WE {sum.weekendGrade}
                  </span>
                </div>
                <div style={{ fontSize: "17px", fontWeight: 800, color: "#0B0D10" }}>
                  {sum.weekendGrade === "—"
                    ? "No weekend trains"
                    : `${weToken.word} · ~${sum.weekendHEff?.toFixed(1)}m typical wait`}
                </div>
                <div style={{ fontSize: "12.5px", color: "#475569", marginTop: "3px" }}>
                  {sum.weekendGrade === "—"
                    ? "Weekdays only (0 weekend trains)"
                    : `${weSourceLabel} (${weDay.countRaw} trips)`}
                </div>
              </div>
            </div>

            {/* Direct-only disclosure when timed 1-transfers lift grade */}
            {hasTransferLift && (
              <div
                style={{
                  marginTop: "14px",
                  padding: "10px 14px",
                  background: "#EFF6FF",
                  border: "1px solid #BFDBFE",
                  borderRadius: "8px",
                  fontSize: "12.5px",
                  color: "#1E3A8A",
                }}
              >
                <strong>Practical transfer note:</strong> Direct single-seat trains alone score{" "}
                <span class="mono">
                  WD {sum.directWeekdayGrade} ({sum.directWeekdayHEff ?? "—"}m)
                </span>
                ; fast timed connections raise the trip convenience grade.
              </div>
            )}

            {/* When Trains Run */}
            <div style={{ marginTop: "18px", paddingTop: "16px", borderTop: "1px solid #F1F5F9" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "8px" }}>
                <span style={{ fontSize: "13.5px", fontWeight: 700, color: "#0B0D10" }}>
                  When trains run · {activeTier.name}
                </span>
                <div style={{ display: "inline-flex", gap: "4px", background: "#F1F5F9", padding: "3px", borderRadius: "6px" }}>
                  <button
                    type="button"
                    onClick={() => setSchedDay("weekday")}
                    style={{
                      padding: "3px 10px",
                      borderRadius: "4px",
                      border: "none",
                      fontSize: "11.5px",
                      fontWeight: 700,
                      cursor: "pointer",
                      background: schedDay === "weekday" ? "#FFFFFF" : "transparent",
                      color: schedDay === "weekday" ? "#0B0D10" : "#64748B",
                    }}
                  >
                    Weekday
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedDay("sunday")}
                    style={{
                      padding: "3px 10px",
                      borderRadius: "4px",
                      border: "none",
                      fontSize: "11.5px",
                      fontWeight: 700,
                      cursor: "pointer",
                      background: schedDay === "sunday" ? "#FFFFFF" : "transparent",
                      color: schedDay === "sunday" ? "#0B0D10" : "#64748B",
                    }}
                  >
                    Sunday
                  </button>
                </div>
              </div>
              <div dangerouslySetInnerHTML={{ __html: schedSvg }} />
            </div>
          </div>

          {/* Comparison Trips */}
          {trip.comparisons && trip.comparisons.length > 0 && (
            <div style={{ marginBottom: "18px" }}>
              <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#64748B", marginBottom: "10px" }}>
                Compare nearby trips
              </div>
              <div class="grid-3col">
                {trip.comparisons.map((c) => {
                  const chip = renderBadgeHtml({
                    wd: c.wdGrade,
                    we: c.weGrade,
                    size: "micro",
                    lockup: "none",
                    condense: c.wdGrade === c.weGrade && c.wdGrade !== "—",
                  });
                  return (
                    <a
                      key={c.label}
                      href={c.tripSlug ? `/trip/${c.tripSlug}` : "/explore"}
                      class="web-card"
                      style={{
                        padding: "13px 14px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "10px",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "13px", fontWeight: 700, color: "#0B0D10" }}>{c.label}</div>
                        <div style={{ fontSize: "11px", color: "#64748B", marginTop: "2px" }}>{c.meta}</div>
                      </div>
                      <span dangerouslySetInnerHTML={{ __html: chip }} />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quiet Footer Row */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", fontSize: "12.5px", color: "#64748B" }}>
            <a href={`/station/${trip.originSlug}`} class="link">
              See all trips from {trip.originName} →
            </a>
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <a href={`/studio`} class="link" style={{ color: "#475569", fontWeight: 500 }}>Print sign</a>
              <span>·</span>
              <a href={`/badge/trip/${trip.originSlug}/${trip.destSlug}.svg${activeTier.slug !== "combined" ? `?service=${activeTier.slug}` : ""}`} class="link" style={{ color: "#475569", fontWeight: 500 }}>Embed badge</a>
              <span>·</span>
              <a href="/about" class="link" style={{ color: "#475569", fontWeight: 500 }}>How grades work</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
