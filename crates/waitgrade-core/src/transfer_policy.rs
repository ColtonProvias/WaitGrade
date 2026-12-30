//! Unified WaitGrade Spec v0.4 transfer realism policy (ADR 0013):
//! service-class buffers/slack, walk discomfort, cross-agency & progressive hop
//! penalties, `transfer_type = 1` timed-transfer handling, headway-scaled
//! missed-connection risk, and direct-dominance suppression.

use crate::headway::{js_round, round_to};
use crate::tiers::{is_part_week, pick_worse_day};
use crate::types::{
    DefaultServiceClass, DisplayGrade, DistanceTier, ModeCode, OdDayEvaluation, OdSummary,
    StationDestinationRow, TransferClass, TransferKind,
};

/// Active WaitGrade specification version implemented by this core crate.
pub const SPEC_VERSION: &str = "0.4";

/// Walk-time discomfort multiplier applied to every transfer walk minute.
pub const WALK_DISCOMFORT_MULTIPLIER: f64 = 1.0;

/// Cross-agency transfer penalty when both feeds are open turn-up-and-go (minutes).
pub const CROSS_AGENCY_PENALTY_OPEN_MIN: f64 = 5.0;

/// Cross-agency transfer penalty when either feed is gated or reserved-intercity (minutes).
pub const CROSS_AGENCY_PENALTY_GATED_MIN: f64 = 9.0;

/// Progressive per-hop friction penalty for hop 1, hop 2, and hop 3+ (minutes).
pub const PROGRESSIVE_HOP_PENALTIES_MIN: [f64; 3] = [0.0, 4.0, 8.0];

/// Hub-penalty multiplier for guaranteed timed transfers (`transfer_type == 1`).
pub const TIMED_TRANSFER_HUB_FACTOR: f64 = 0.5;

/// Minimum hub penalty floor for guaranteed timed transfers (`transfer_type == 1`, minutes).
pub const TIMED_TRANSFER_HUB_FLOOR_MIN: f64 = 2.0;

/// Wait threshold below which unguaranteed transfers incur missed-connection risk (minutes).
pub const MISSED_CONN_RISK_WAIT_THRESHOLD_MIN: f64 = 8.0;

/// Minimum next-leg headway required before missed-connection risk applies (minutes).
pub const MISSED_CONN_RISK_NEXT_HEADWAY_THRESHOLD_MIN: f64 = 10.0;

/// Linear scaling factor for missed-connection risk penalty relative to next-leg headway.
pub const MISSED_CONN_RISK_FACTOR: f64 = 0.25;

/// Maximum missed-connection risk penalty cap (minutes).
pub const MISSED_CONN_RISK_CAP_MIN: f64 = 15.0;

/// Maximum waiting slack after minimum transfer gap by service class (minutes).
pub const URBAN_MAX_SLACK_MIN: f64 = 10.0;
pub const REGIONAL_MAX_SLACK_MIN: f64 = 40.0;
pub const INTERCITY_MAX_SLACK_MIN: f64 = 120.0;
pub const LONG_DISTANCE_MAX_SLACK_MIN: f64 = 300.0;

/// Direct-dominance suppression thresholds when direct-only WD grade is A/B.
pub const DIRECT_DOMINANCE_MIN_GAIN_MIN: f64 = 1.0;
pub const DIRECT_DOMINANCE_MIN_GAIN_FRAC: f64 = 0.05;

/// Transfer-lift cue thresholds (#26) for surfacing `"Transfer at <Hub> · Direct alone: <Grade>"`.
pub const TRANSFER_LIFT_MIN_HEFF_FRAC: f64 = 0.15;
pub const TRANSFER_LIFT_MIN_SHARE_FRAC: f64 = 0.10;

/// Effective service class used for Range-RAPTOR boarding buffers and slack windows.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum ServiceClass {
    Urban = 0,
    Regional = 1,
    InterCity = 2,
    LongDistance = 3,
}

impl ServiceClass {
    #[inline]
    pub fn board_buffer_min(self, is_same_feed: bool) -> f64 {
        match self {
            Self::Urban => 2.0,
            Self::Regional => {
                if is_same_feed {
                    2.0
                } else {
                    4.0
                }
            }
            Self::InterCity => 10.0,
            Self::LongDistance => 20.0,
        }
    }

    #[inline]
    pub fn max_slack_min(self) -> f64 {
        match self {
            Self::Urban => URBAN_MAX_SLACK_MIN,
            Self::Regional => REGIONAL_MAX_SLACK_MIN,
            Self::InterCity => INTERCITY_MAX_SLACK_MIN,
            Self::LongDistance => LONG_DISTANCE_MAX_SLACK_MIN,
        }
    }
}

/// Resolves the default `TransferClass` for a feed when CUE omits an explicit override.
#[inline]
pub fn default_transfer_class(mode: ModeCode, service_class: DefaultServiceClass) -> TransferClass {
    match service_class {
        DefaultServiceClass::Intercity | DefaultServiceClass::LongDistance => {
            TransferClass::ReservedIntercity
        }
        DefaultServiceClass::Regional => TransferClass::GatedCrossAgency,
        DefaultServiceClass::Urban => TransferClass::OpenTurnUpAndGo,
        DefaultServiceClass::Auto => match mode {
            ModeCode::Hsr => TransferClass::ReservedIntercity,
            ModeCode::Rail => TransferClass::GatedCrossAgency,
            ModeCode::Metro | ModeCode::Lrt | ModeCode::Brt | ModeCode::Bus | ModeCode::Ferry => {
                TransferClass::OpenTurnUpAndGo
            }
        },
    }
}

use crate::shard_io::{DayKind, ShardView, SAME_ARR_OFFSET_SENTINEL};

/// Route span threshold at or above which `Intercity` / `Auto+Hsr` routes upgrade to `LongDistance` (6h = 360m).
pub const LONG_DISTANCE_SPAN_THRESHOLD_TENTHS: i32 = 3600;

/// Resolves a route's effective `ServiceClass` from shard default class, route mode, and max trip span (tenths of a minute).
#[inline]
pub fn resolve_route_service_class(
    default_cls: DefaultServiceClass,
    mode: ModeCode,
    max_span_tenths: i32,
) -> ServiceClass {
    match default_cls {
        DefaultServiceClass::Urban => ServiceClass::Urban,
        DefaultServiceClass::Regional => ServiceClass::Regional,
        DefaultServiceClass::Intercity => {
            if max_span_tenths >= LONG_DISTANCE_SPAN_THRESHOLD_TENTHS {
                ServiceClass::LongDistance
            } else {
                ServiceClass::InterCity
            }
        }
        DefaultServiceClass::LongDistance => ServiceClass::LongDistance,
        DefaultServiceClass::Auto => match mode {
            ModeCode::Metro | ModeCode::Lrt | ModeCode::Brt | ModeCode::Bus | ModeCode::Ferry => {
                ServiceClass::Urban
            }
            ModeCode::Hsr => {
                if max_span_tenths >= LONG_DISTANCE_SPAN_THRESHOLD_TENTHS {
                    ServiceClass::LongDistance
                } else {
                    ServiceClass::InterCity
                }
            }
            ModeCode::Rail => ServiceClass::Regional,
        },
    }
}

/// Computes per-route effective `ServiceClass` once from a shard view so both evaluators share identical classifications.
pub fn compute_shard_route_service_classes(
    default_cls: DefaultServiceClass,
    default_mode: ModeCode,
    view: &ShardView<'_>,
) -> Vec<ServiceClass> {
    let num_routes = view.num_routes();
    let mut modes = Vec::with_capacity(num_routes);
    let mut needs_span = default_cls == DefaultServiceClass::Intercity;
    for r_idx in 0..num_routes {
        let mode = view
            .route(r_idx as u32)
            .get_mode()
            .map(ModeCode::from_capnp)
            .unwrap_or(default_mode);
        if default_cls == DefaultServiceClass::Auto && mode == ModeCode::Hsr {
            needs_span = true;
        }
        modes.push(mode);
    }

    let mut max_span_by_route = if needs_span {
        vec![0_i32; num_routes]
    } else {
        Vec::new()
    };
    if needs_span {
        for dk in [DayKind::Weekday, DayKind::Saturday, DayKind::Sunday] {
            let n = view.day_len(dk);
            for i in 0..n {
                let tr = view.day_trip(dk, i);
                let r_idx = tr.get_route_idx() as usize;
                if max_span_by_route[r_idx] >= LONG_DISTANCE_SPAN_THRESHOLD_TENTHS {
                    continue;
                }
                let p_idx = tr.get_pattern_idx() as usize;
                let pat_len = view.pattern_len(p_idx);
                if pat_len < 2 {
                    continue;
                }
                let dep_off = tr.get_dep_offset_idx();
                let raw_arr = tr.get_arr_offset_idx();
                let arr_off = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                    dep_off
                } else {
                    raw_arr
                };
                let span =
                    view.offset_tenths(arr_off, pat_len - 1) - view.offset_tenths(dep_off, 0);
                if span > max_span_by_route[r_idx] {
                    max_span_by_route[r_idx] = span;
                }
            }
        }
    }

    modes
        .into_iter()
        .enumerate()
        .map(|(r_idx, mode)| {
            let span_t = max_span_by_route.get(r_idx).copied().unwrap_or(0);
            resolve_route_service_class(default_cls, mode, span_t)
        })
        .collect()
}

#[inline]
pub fn day_kind_for_offset(base: DayKind, day_shift: i32) -> DayKind {
    match (base, day_shift) {
        (DayKind::Weekday, _) => DayKind::Weekday,
        (DayKind::Saturday, 0) => DayKind::Saturday,
        (DayKind::Saturday, 1) => DayKind::Sunday,
        (DayKind::Saturday, _) => DayKind::Weekday,
        (DayKind::Sunday, -1) => DayKind::Saturday,
        (DayKind::Sunday, 0) => DayKind::Sunday,
        (DayKind::Sunday, _) => DayKind::Weekday,
    }
}

#[inline]
pub fn tier_max_transfers(tier: DistanceTier) -> usize {
    match tier {
        DistanceTier::Urban | DistanceTier::Regional => 2,
        DistanceTier::InterCity => 3,
        DistanceTier::LongDistance => 4,
    }
}

#[inline]
pub fn tier_day_horizon(tier: DistanceTier) -> i32 {
    match tier {
        DistanceTier::LongDistance => 5,
        DistanceTier::Urban | DistanceTier::Regional | DistanceTier::InterCity => 2,
    }
}

#[inline]
pub fn walk_eligible(kind: TransferKind, walk_min: u8, tier: DistanceTier) -> bool {
    let cap = match kind {
        TransferKind::InStation => 30,
        TransferKind::SameComplex => match tier {
            DistanceTier::Urban | DistanceTier::Regional => 20,
            DistanceTier::InterCity | DistanceTier::LongDistance => 30,
        },
        TransferKind::StreetWalk => match tier {
            DistanceTier::Urban => 15,
            DistanceTier::Regional => 20,
            DistanceTier::InterCity | DistanceTier::LongDistance => 30,
        },
    };
    walk_min <= cap
}

/// Computes the effective boarding buffer (minutes) for a transfer between two feeds/classes.
///
/// - Guaranteed timed transfers (`transfer_type == 1`) bypass `board_buffer_min` (`0.0`).
/// - Reserved-intercity connections apply `max(base_buffer, min_guaranteed_conn_min)`.
#[inline]
#[allow(clippy::too_many_arguments)]
pub fn effective_board_buffer_min(
    next_cls: ServiceClass,
    is_same_feed: bool,
    from_class: TransferClass,
    to_class: TransferClass,
    from_min_conn: u16,
    to_min_conn: u16,
    transfer_type: u8,
) -> f64 {
    if transfer_type == 1 {
        return 0.0;
    }
    let base = next_cls.board_buffer_min(is_same_feed);
    let mut reserved_floor = 0u16;
    if from_class == TransferClass::ReservedIntercity {
        reserved_floor = reserved_floor.max(from_min_conn);
    }
    if to_class == TransferClass::ReservedIntercity {
        reserved_floor = reserved_floor.max(to_min_conn);
    }
    base.max(reserved_floor as f64)
}

/// Returns progressive hop friction in tenths of a minute (`hop 1 -> +0m, hop 2 -> +4m, hop 3+ -> +8m`).
#[inline]
pub fn progressive_hop_penalty_tenths(hop_index_1based: u8) -> i32 {
    let mins = match hop_index_1based {
        0 | 1 => PROGRESSIVE_HOP_PENALTIES_MIN[0],
        2 => PROGRESSIVE_HOP_PENALTIES_MIN[1],
        _ => PROGRESSIVE_HOP_PENALTIES_MIN[2],
    };
    js_round(mins * 10.0) as i32
}

/// Headway-scaled missed-connection risk in tenths of a minute.
/// Applies only to unguaranteed transfers with `wait_after_walk_min < 8m` and `next_headway_min > 10m`.
#[inline]
pub fn missed_connection_risk_tenths(
    wait_after_walk_min: f64,
    next_headway_min: Option<f64>,
    is_guaranteed: bool,
) -> i32 {
    if is_guaranteed || wait_after_walk_min >= MISSED_CONN_RISK_WAIT_THRESHOLD_MIN {
        return 0;
    }
    let Some(h_next) = next_headway_min else {
        return 0;
    };
    if h_next <= MISSED_CONN_RISK_NEXT_HEADWAY_THRESHOLD_MIN || !h_next.is_finite() {
        return 0;
    }
    let tightness = ((MISSED_CONN_RISK_WAIT_THRESHOLD_MIN - wait_after_walk_min.max(0.0))
        / MISSED_CONN_RISK_WAIT_THRESHOLD_MIN)
        .max(0.0);
    let risk_min = (MISSED_CONN_RISK_FACTOR * h_next * tightness).min(MISSED_CONN_RISK_CAP_MIN);
    js_round(risk_min * 10.0) as i32
}

/// Inputs for computing the static portion of a single transfer edge penalty (before risk).
#[derive(Copy, Clone, Debug)]
pub struct TransferEdgePenaltyInput {
    pub hub_pen_u: u8,
    pub hub_pen_v: u8,
    pub walk_min: u8,
    pub is_cross_feed: bool,
    pub from_class: TransferClass,
    pub to_class: TransferClass,
    pub transfer_type: u8,
    pub hop_index_1based: u8,
}

/// Computes static transfer penalty in tenths of a minute (hub + walk discomfort + cross-agency + hop friction).
#[inline]
pub fn compute_transfer_edge_penalty_tenths(input: TransferEdgePenaltyInput) -> i32 {
    let raw_hub = input.hub_pen_u.max(input.hub_pen_v) as f64;
    let hub_min = if input.transfer_type == 1 {
        (raw_hub * TIMED_TRANSFER_HUB_FACTOR).max(TIMED_TRANSFER_HUB_FLOOR_MIN)
    } else {
        raw_hub
    };
    let walk_min = input.walk_min as f64 * WALK_DISCOMFORT_MULTIPLIER;
    let cross_min = if input.is_cross_feed {
        if input.from_class == TransferClass::OpenTurnUpAndGo
            && input.to_class == TransferClass::OpenTurnUpAndGo
        {
            CROSS_AGENCY_PENALTY_OPEN_MIN
        } else {
            CROSS_AGENCY_PENALTY_GATED_MIN
        }
    } else {
        0.0
    };
    let base_t = js_round((hub_min + walk_min + cross_min) * 10.0) as i32;
    base_t + progressive_hop_penalty_tenths(input.hop_index_1based)
}

/// Returns `true` when direct weekday service is already `A`/`B` and transfer
/// routing improves `H_eff` by less than `1.0m` or less than `5%`.
#[inline]
pub fn should_suppress_transfers_for_direct_dominance(
    direct_wd_grade: DisplayGrade,
    direct_wd_h_eff: Option<f64>,
    combined_wd_h_eff: Option<f64>,
) -> bool {
    let is_ab = matches!(direct_wd_grade, DisplayGrade::A | DisplayGrade::B);
    if !is_ab {
        return false;
    }
    let (Some(d_heff), Some(c_heff)) = (direct_wd_h_eff, combined_wd_h_eff) else {
        return false;
    };
    if !d_heff.is_finite() || d_heff <= 0.0 || !c_heff.is_finite() {
        return false;
    }
    let gain_min = d_heff - c_heff;
    let gain_frac = gain_min / d_heff;
    gain_min < DIRECT_DOMINANCE_MIN_GAIN_MIN || gain_frac < DIRECT_DOMINANCE_MIN_GAIN_FRAC
}

/// Returns `true` when a station destination row has a user-visible transfer lift
/// aligned with ADR 0013 §5: at least one kept transfer across WD/Sat/Sun AND either
/// a weekday letter-grade lift, a weekend letter-grade lift, or a weekday `H_eff`
/// reduction >= 15% with >= 10% weekday transfer share (or zero direct departures).
pub fn station_row_has_transfer_lift(
    summary: &OdSummary,
    wd: &OdDayEvaluation,
    sat: &OdDayEvaluation,
    sun: &OdDayEvaluation,
) -> bool {
    if wd.transfer_kept + sat.transfer_kept + sun.transfer_kept == 0 {
        return false;
    }
    if summary.direct_weekday_grade != summary.weekday_grade
        || summary.direct_is_247_weekday != summary.is_247_weekday
        || summary.direct_weekend_grade != summary.weekend_grade
        || summary.direct_is_247_weekend != summary.is_247_weekend
    {
        return true;
    }
    let (Some(d_heff), Some(c_heff)) = (summary.direct_weekday_h_eff, summary.weekday_h_eff) else {
        return false;
    };
    if !d_heff.is_finite() || d_heff <= 0.0 || !c_heff.is_finite() || c_heff <= 0.0 {
        return false;
    }
    let gain_frac = (d_heff - c_heff) / d_heff;
    if gain_frac < TRANSFER_LIFT_MIN_HEFF_FRAC - 1e-9 {
        return false;
    }
    if wd.direct_kept == 0 {
        return true;
    }
    let wd_total = wd.direct_kept + wd.transfer_kept;
    (wd.transfer_kept as f64) / (wd_total as f64) >= TRANSFER_LIFT_MIN_SHARE_FRAC - 1e-9
}

/// Applies transfer evaluation results to a direct-only `StationDestinationRow`.
/// When direct-dominance suppression triggers, `row` retains its direct-only metrics
/// and all `direct_*` lift cues are cleared to `None`.
pub fn apply_station_transfer_eval(
    row: &mut StationDestinationRow,
    summary: &OdSummary,
    wd_direct: &OdDayEvaluation,
    wd: &OdDayEvaluation,
    sat: &OdDayEvaluation,
    sun: &OdDayEvaluation,
) {
    if wd.count_raw == 0 && sat.count_raw == 0 && sun.count_raw == 0 {
        return;
    }
    if should_suppress_transfers_for_direct_dominance(
        wd_direct.display_grade,
        wd_direct.h_eff,
        wd.h_eff,
    ) {
        row.direct_wd_grade = None;
        row.direct_wd_247 = false;
        row.direct_wd_h_eff = None;
        row.direct_we_grade = None;
        row.direct_we_247 = false;
        return;
    }
    let wk = pick_worse_day(sat, sun);
    row.dur_min = wd
        .min_dur_min
        .map(|d| js_round(d) as i64)
        .or_else(|| wk.min_dur_min.map(|d| js_round(d) as i64));
    row.wd_grade = summary.weekday_grade;
    row.wd_247 = summary.is_247_weekday;
    row.wd_h_eff = summary.weekday_h_eff;
    row.we_grade = summary.weekend_grade;
    row.we_247 = summary.is_247_weekend;
    row.we_h_eff = summary.weekend_h_eff;
    row.sat_h_eff = sat.h_eff.map(|v| round_to(v, 1));
    row.sun_h_eff = sun.h_eff.map(|v| round_to(v, 1));
    row.wd_count = wd.count_raw;
    row.we_count = if sat.count_raw.min(sun.count_raw) == 0 {
        sat.count_raw.max(sun.count_raw)
    } else {
        wk.count_raw
    };
    row.is_part_week = is_part_week(wd.count_raw, sat.count_raw, sun.count_raw);
    if station_row_has_transfer_lift(summary, wd, sat, sun) {
        row.direct_wd_grade = Some(summary.direct_weekday_grade);
        row.direct_wd_247 = summary.direct_is_247_weekday;
        row.direct_wd_h_eff = Some(summary.direct_weekday_h_eff);
        let we_changed = summary.direct_weekend_grade != summary.weekend_grade
            || summary.direct_is_247_weekend != summary.is_247_weekend;
        row.direct_we_grade = we_changed.then_some(summary.direct_weekend_grade);
        row.direct_we_247 = we_changed && summary.direct_is_247_weekend;
    } else {
        row.direct_wd_grade = None;
        row.direct_wd_247 = false;
        row.direct_wd_h_eff = None;
        row.direct_we_grade = None;
        row.direct_we_247 = false;
    }
}

#[inline]
pub fn same_feed_transfer_window(
    shard: &crate::shard_io::LoadedShard,
    leg1_cls: ServiceClass,
    leg2_cls: ServiceClass,
) -> (f64, f64) {
    let min_buf = effective_board_buffer_min(
        leg2_cls,
        true,
        shard.transfer_class,
        shard.transfer_class,
        shard.min_guaranteed_conn_min,
        shard.min_guaranteed_conn_min,
        0,
    );
    let max_slack = leg1_cls.max_slack_min().max(leg2_cls.max_slack_min());
    (min_buf, min_buf + max_slack)
}

#[inline]
pub fn same_feed_route_pair_window(
    shard: &crate::shard_io::LoadedShard,
    leg1_route_idx: u32,
    leg2_route_idx: u32,
) -> (f64, f64) {
    let fallback = resolve_route_service_class(shard.default_service_class, shard.default_mode, 0);
    let leg1_cls = shard
        .derived
        .route_service_classes
        .get(leg1_route_idx as usize)
        .copied()
        .unwrap_or(fallback);
    let leg2_cls = shard
        .derived
        .route_service_classes
        .get(leg2_route_idx as usize)
        .copied()
        .unwrap_or(fallback);
    same_feed_transfer_window(shard, leg1_cls, leg2_cls)
}

#[inline]
pub fn same_feed_transfer_window_bounds(shard: &crate::shard_io::LoadedShard) -> (f64, f64) {
    let classes = &shard.derived.route_service_classes;
    let (min_cls, max_cls) = if let (Some(&min_c), Some(&max_c)) =
        (classes.iter().min(), classes.iter().max())
    {
        (min_c, max_c)
    } else {
        let fb = resolve_route_service_class(shard.default_service_class, shard.default_mode, 0);
        (fb, fb)
    };
    (
        same_feed_transfer_window(shard, min_cls, min_cls).0,
        same_feed_transfer_window(shard, max_cls, max_cls).1,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn format_same_feed_calculation_note(
    window: (f64, f64),
    direct_cnt: usize,
    xfer_cnt: usize,
    day_ctx: &str,
    dir_tag: &str,
    dir_grade: &str,
    dir_wait_opt: Option<f64>,
    hub_desc: &str,
    hub_pen_min: u8,
) -> String {
    let mix_desc = if direct_cnt > 0 {
        let dir_wait = dir_wait_opt
            .map(|h| format!(" · {:.1} min", h))
            .unwrap_or_default();
        format!(
            "{direct_cnt} direct + {xfer_cnt} 1-transfer {day_ctx} departures (direct alone: {dir_tag} {dir_grade}{dir_wait})"
        )
    } else {
        format!("{xfer_cnt} timed 1-transfer {day_ctx} departures (no direct service)")
    };
    let pen_desc = if hub_pen_min > 0 {
        format!("+{hub_pen_min} min station transfer penalty")
    } else {
        "0 min transfer penalty".to_string()
    };
    let (min_buf_i, max_wait_i) = (window.0 as i64, window.1 as i64);
    format!(
        "Combined {mix_desc} using timed {min_buf_i}–{max_wait_i} min connections {hub_desc} ({pen_desc} included as a connection cushion)."
    )
}
