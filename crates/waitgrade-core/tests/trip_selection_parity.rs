#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::fs;
use std::path::PathBuf;

use serde::Deserialize;
use waitgrade_core::trip_selection::{is_better_trip_candidate, should_bypass_multihop};
use waitgrade_core::types::{
    DisplayGrade, DistanceTier, GradeLetter, OdDayEvaluation, OdSummary, ServiceDates,
    ServiceTierEvaluation, SourceKind, TripSnapshot,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParityFixture {
    bypass_cases: Vec<BypassCase>,
    comparator_cases: Vec<ComparatorCase>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BypassCase {
    name: String,
    direct_wd_grade: DisplayGrade,
    #[serde(default, rename = "directWd247")]
    direct_wd_247: bool,
    direct_we_grade: DisplayGrade,
    #[serde(default, rename = "directWe247")]
    direct_we_247: bool,
    wd_count_raw: usize,
    expected: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ComparatorCase {
    name: String,
    incumbent: SnapshotSpec,
    candidate: SnapshotSpec,
    expected: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotSpec {
    direct_wd_grade: DisplayGrade,
    #[serde(default, rename = "directWd247")]
    direct_wd_247: bool,
    #[serde(rename = "directWdHEff")]
    direct_wd_h_eff: Option<f64>,
    direct_we_grade: DisplayGrade,
    #[serde(default, rename = "directWe247")]
    direct_we_247: bool,
    #[serde(rename = "directWeHEff")]
    direct_we_h_eff: Option<f64>,
    wd_grade: DisplayGrade,
    #[serde(default, rename = "wd247")]
    wd_247: bool,
    #[serde(rename = "wdHEff")]
    wd_h_eff: Option<f64>,
    we_grade: DisplayGrade,
    #[serde(default, rename = "we247")]
    we_247: bool,
    #[serde(rename = "weHEff")]
    we_h_eff: Option<f64>,
    wd_count_raw: usize,
    sat_count_raw: usize,
    sun_count_raw: usize,
    uses_transfers: bool,
}

fn make_day(
    grade: DisplayGrade,
    h_eff: Option<f64>,
    count_raw: usize,
    transfer_kept: usize,
) -> OdDayEvaluation {
    OdDayEvaluation {
        count_raw,
        count_active: count_raw,
        t_fast_min: 30.0,
        w_min: 0.0,
        m_min: 0.0,
        h_eff,
        sum_sq_min2: None,
        grade: GradeLetter::C,
        display_grade: grade,
        is_247: false,
        max_raw_gap_min: 0.0,
        excised_window: None,
        departures_mod1440: vec![],
        min_dur_min: None,
        median_dur_min: None,
        direct_kept: count_raw.saturating_sub(transfer_kept),
        transfer_kept,
        overtaken_dropped: 0,
        dur_cap_dropped: 0,
    }
}

fn make_snapshot(spec: &SnapshotSpec) -> TripSnapshot {
    let summary = OdSummary {
        weekday_grade: spec.wd_grade,
        weekday_h_eff: spec.wd_h_eff,
        weekend_grade: spec.we_grade,
        weekend_h_eff: spec.we_h_eff,
        direct_weekday_grade: spec.direct_wd_grade,
        direct_weekday_h_eff: spec.direct_wd_h_eff,
        direct_weekend_grade: spec.direct_we_grade,
        direct_weekend_h_eff: spec.direct_we_h_eff,
        is_247_weekday: spec.wd_247,
        is_247_weekend: spec.we_247,
        direct_is_247_weekday: spec.direct_wd_247,
        direct_is_247_weekend: spec.direct_we_247,
        condense_daily: false,
    };
    let direct_only_summary = OdSummary {
        weekday_grade: spec.direct_wd_grade,
        weekday_h_eff: spec.direct_wd_h_eff,
        weekend_grade: spec.direct_we_grade,
        weekend_h_eff: spec.direct_we_h_eff,
        direct_weekday_grade: spec.direct_wd_grade,
        direct_weekday_h_eff: spec.direct_wd_h_eff,
        direct_weekend_grade: spec.direct_we_grade,
        direct_weekend_h_eff: spec.direct_we_h_eff,
        is_247_weekday: spec.direct_wd_247,
        is_247_weekend: spec.direct_we_247,
        direct_is_247_weekday: spec.direct_wd_247,
        direct_is_247_weekend: spec.direct_we_247,
        condense_daily: false,
    };
    let xfer_kept = usize::from(spec.uses_transfers);
    TripSnapshot {
        origin_code: "ORIG".to_string(),
        origin_slug: "orig".to_string(),
        origin_name: "Origin".to_string(),
        dest_code: "DEST".to_string(),
        dest_slug: "dest".to_string(),
        dest_name: "Destination".to_string(),
        distance_km: 100.0,
        distance_source: "test".to_string(),
        tier: DistanceTier::InterCity,
        operators: vec!["Test".to_string()],
        modes: vec![],
        fastest_dur_min: None,
        median_dur_min: None,
        combined: ServiceTierEvaluation {
            slug: "combined".to_string(),
            name: "Combined".to_string(),
            tagline: String::new(),
            badge_note: None,
            summary,
            weekday: make_day(spec.wd_grade, spec.wd_h_eff, spec.wd_count_raw, xfer_kept),
            saturday: make_day(spec.we_grade, spec.we_h_eff, spec.sat_count_raw, 0),
            sunday: make_day(spec.we_grade, spec.we_h_eff, spec.sun_count_raw, 0),
            weekday_periods: None,
        },
        tiers: vec![],
        direct_only_summary,
        dates: ServiceDates {
            weekday: "2026-12-01".to_string(),
            saturday: "2026-12-05".to_string(),
            sunday: "2026-12-06".to_string(),
        },
        source: "test".to_string(),
        source_kind: SourceKind::Gtfs,
        feed_ids: None,
        comparisons: None,
        transfer_summary: None,
    }
}

fn load_fixture() -> ParityFixture {
    let mut path = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    path.push("../../testing/fixtures/trip_selection_parity.json");
    let raw = fs::read_to_string(&path).expect("read trip_selection_parity.json");
    serde_json::from_str(&raw).expect("parse trip_selection_parity.json")
}

#[test]
fn should_bypass_multihop_matches_shared_fixture() {
    let fixture = load_fixture();
    for case in &fixture.bypass_cases {
        let snap = make_snapshot(&SnapshotSpec {
            direct_wd_grade: case.direct_wd_grade,
            direct_wd_247: case.direct_wd_247,
            direct_wd_h_eff: None,
            direct_we_grade: case.direct_we_grade,
            direct_we_247: case.direct_we_247,
            direct_we_h_eff: None,
            wd_grade: case.direct_wd_grade,
            wd_247: case.direct_wd_247,
            wd_h_eff: None,
            we_grade: case.direct_we_grade,
            we_247: case.direct_we_247,
            we_h_eff: None,
            wd_count_raw: case.wd_count_raw,
            sat_count_raw: 0,
            sun_count_raw: 0,
            uses_transfers: false,
        });
        assert_eq!(
            should_bypass_multihop(&snap),
            case.expected,
            "bypass case failed: {}",
            case.name
        );
    }
}

#[test]
fn is_better_trip_candidate_matches_shared_fixture() {
    let fixture = load_fixture();
    for case in &fixture.comparator_cases {
        let incumbent = make_snapshot(&case.incumbent);
        let candidate = make_snapshot(&case.candidate);
        assert_eq!(
            is_better_trip_candidate(&candidate, &incumbent),
            case.expected,
            "comparator case failed: {}",
            case.name
        );
    }
}

fn base_spec() -> SnapshotSpec {
    SnapshotSpec {
        direct_wd_grade: DisplayGrade::C,
        direct_wd_247: false,
        direct_wd_h_eff: Some(12.0),
        direct_we_grade: DisplayGrade::C,
        direct_we_247: false,
        direct_we_h_eff: Some(12.0),
        wd_grade: DisplayGrade::C,
        wd_247: false,
        wd_h_eff: Some(12.0),
        we_grade: DisplayGrade::C,
        we_247: false,
        we_h_eff: Some(12.0),
        wd_count_raw: 50,
        sat_count_raw: 20,
        sun_count_raw: 20,
        uses_transfers: false,
    }
}

#[test]
fn is_better_trip_candidate_handles_non_finite_h_eff() {
    let cases = vec![
        (
            "candidate NaN vs incumbent finite",
            SnapshotSpec {
                wd_h_eff: Some(12.0),
                ..base_spec()
            },
            SnapshotSpec {
                wd_h_eff: Some(f64::NAN),
                ..base_spec()
            },
            false,
        ),
        (
            "candidate +Infinity vs incumbent finite",
            SnapshotSpec {
                wd_h_eff: Some(12.0),
                ..base_spec()
            },
            SnapshotSpec {
                wd_h_eff: Some(f64::INFINITY),
                ..base_spec()
            },
            false,
        ),
        (
            "candidate finite vs incumbent NaN (non-dominant WD C)",
            SnapshotSpec {
                wd_h_eff: Some(f64::NAN),
                ..base_spec()
            },
            SnapshotSpec {
                wd_h_eff: Some(12.0),
                ..base_spec()
            },
            true,
        ),
        (
            "candidate finite vs incumbent NaN suppressed under direct B (6.8m -> 6.0m)",
            SnapshotSpec {
                direct_wd_grade: DisplayGrade::B,
                direct_wd_h_eff: Some(6.8),
                wd_grade: DisplayGrade::B,
                wd_h_eff: Some(f64::NAN),
                ..base_spec()
            },
            SnapshotSpec {
                direct_wd_grade: DisplayGrade::B,
                direct_wd_h_eff: Some(6.8),
                wd_grade: DisplayGrade::B,
                wd_h_eff: Some(6.0),
                uses_transfers: true,
                ..base_spec()
            },
            false,
        ),
        (
            "candidate NaN vs incumbent +Infinity falls through to count tie-breaker",
            SnapshotSpec {
                wd_h_eff: Some(f64::INFINITY),
                wd_count_raw: 50,
                ..base_spec()
            },
            SnapshotSpec {
                wd_h_eff: Some(f64::NAN),
                wd_count_raw: 60,
                ..base_spec()
            },
            true,
        ),
        (
            "incumbent directWdHEff NaN does not suppress transfer improvement",
            SnapshotSpec {
                direct_wd_grade: DisplayGrade::B,
                direct_wd_h_eff: Some(f64::NAN),
                wd_grade: DisplayGrade::B,
                wd_h_eff: Some(6.8),
                ..base_spec()
            },
            SnapshotSpec {
                direct_wd_grade: DisplayGrade::B,
                direct_wd_h_eff: Some(f64::NAN),
                wd_grade: DisplayGrade::B,
                wd_h_eff: Some(6.3),
                uses_transfers: true,
                ..base_spec()
            },
            true,
        ),
        (
            "incumbent directWdHEff 0.0 does not suppress transfer improvement",
            SnapshotSpec {
                direct_wd_grade: DisplayGrade::B,
                direct_wd_h_eff: Some(0.0),
                wd_grade: DisplayGrade::B,
                wd_h_eff: Some(6.8),
                ..base_spec()
            },
            SnapshotSpec {
                direct_wd_grade: DisplayGrade::B,
                direct_wd_h_eff: Some(0.0),
                wd_grade: DisplayGrade::B,
                wd_h_eff: Some(6.3),
                uses_transfers: true,
                ..base_spec()
            },
            true,
        ),
    ];

    for (label, incumbent_spec, candidate_spec, expected) in cases {
        assert_eq!(
            is_better_trip_candidate(
                &make_snapshot(&candidate_spec),
                &make_snapshot(&incumbent_spec)
            ),
            expected,
            "non-finite case failed: {label}"
        );
    }
}
