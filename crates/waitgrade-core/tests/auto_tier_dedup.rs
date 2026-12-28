#![allow(clippy::unwrap_used, clippy::expect_used)]

use waitgrade_core::shard_eval::{evaluate_trip_across_shards, TripShardEntry};
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass, TripSnapshot,
};

fn mk_stop(id: &str, lat: f64, lon: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.into(),
        code: None,
        slug: id.into(),
        name: id.to_uppercase(),
        lat,
        lon,
        tz_offset_min: None,
    }
}

#[allow(clippy::too_many_arguments)]
fn mk_route(
    id: &str,
    short_name: &str,
    long_name: &str,
    service_key: Option<&str>,
    display_short_name: Option<&str>,
    display_long_name: Option<&str>,
    sort_rank: Option<u16>,
) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.into(),
        short_name: short_name.into(),
        long_name: long_name.into(),
        mode: ModeCode::Rail,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: service_key.map(str::to_string),
        display_short_name: display_short_name.map(str::to_string),
        display_long_name: display_long_name.map(str::to_string),
        color: None,
        text_color: None,
        sort_rank,
    }
}

fn eval_direct_routes(routes: Vec<FeedRouteRecord>, trips_by_route: &[&[f64]]) -> TripSnapshot {
    let mut day_trips = Vec::new();
    for (r_idx, deps) in trips_by_route.iter().enumerate() {
        for &t0 in *deps {
            day_trips.push(CompactTripTuple {
                route_idx: r_idx as u32,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0,
                arr_off_idx: None,
            });
        }
    }
    let shard = FeedScheduleShard {
        feed_id: "synth".into(),
        name: "Synth".into(),
        default_mode: ModeCode::Rail,
        allow_transfers: false,
        tz_offset_min: 60,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: TransferClass::OpenTurnUpAndGo,
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-10-14".into(),
            saturday: "2026-10-17".into(),
            sunday: "2026-10-18".into(),
        },
        calendar_end_date: None,
        stops: vec![mk_stop("a", 46.948, 7.439), mk_stop("b", 47.050, 7.620)],
        routes,
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 20.0]],
        weekday: day_trips.clone(),
        saturday: day_trips.clone(),
        sunday: day_trips,
        transfers: Vec::new(),
    };
    let loaded = LoadedShard::from_json_shard(&shard).expect("load shard");
    let entries = [TripShardEntry {
        shard: &loaded,
        orig_stop_ids: vec!["a".into()],
        dest_stop_ids: vec!["b".into()],
    }];
    evaluate_trip_across_shards(None, "a", "A", None, "b", "B", &entries).expect("eval trip")
}

#[test]
fn sbb_v2_duplicate_route_ids_merge_and_improve_headway() {
    let ir35_a = [480.0, 540.0, 600.0, 660.0];
    let ir35_b = [510.0, 570.0, 630.0, 690.0];
    let ic1 = [495.0, 555.0, 615.0, 675.0];

    let routes = vec![
        mk_route(
            "91-35-A-j26-1",
            "IR35",
            "IR35",
            Some("91-35-A-j26-1"),
            None,
            None,
            Some(2),
        ),
        mk_route(
            "91-35-B-j26-1",
            "IR35",
            "IR35",
            Some("91-35-B-j26-1"),
            None,
            None,
            Some(3),
        ),
        mk_route(
            "91-1-j26-1",
            "IC1",
            "IC1",
            Some("91-1-j26-1"),
            None,
            None,
            Some(1),
        ),
    ];

    let snap = eval_direct_routes(routes, &[&ir35_a, &ir35_b, &ic1]);
    let single = eval_direct_routes(
        vec![
            mk_route(
                "91-35-A-j26-1",
                "IR35",
                "IR35",
                Some("91-35-A-j26-1"),
                None,
                None,
                Some(2),
            ),
            mk_route(
                "91-1-j26-1",
                "IC1",
                "IC1",
                Some("91-1-j26-1"),
                None,
                None,
                Some(1),
            ),
        ],
        &[&ir35_a, &ic1],
    );

    assert_eq!(snap.tiers.len(), 2);
    let ir35 = snap
        .tiers
        .iter()
        .find(|t| t.name == "IR35")
        .expect("merged IR35 tier");
    let ir35_single = single
        .tiers
        .iter()
        .find(|t| t.name == "IR35")
        .expect("single IR35 tier");
    assert_eq!(ir35.slug, "svc-ir35");
    assert_eq!(ir35.weekday.count_raw, 8);
    assert!(ir35.weekday.h_eff < ir35_single.weekday.h_eff);
    assert!(snap.tiers.iter().any(|t| t.name == "IC1"));
}

#[test]
fn legacy_v1_duplicate_route_ids_merge_across_case_and_whitespace() {
    let routes = vec![
        mk_route("r1", "IR35", "IR35", None, None, None, None),
        mk_route("r2", " ir35 ", "IR35", None, None, None, None),
        mk_route("r3", "IC8", "IC8", None, None, None, None),
    ];
    let snap = eval_direct_routes(routes, &[&[480.0, 540.0], &[510.0, 570.0], &[495.0, 555.0]]);
    assert_eq!(snap.tiers.len(), 2);
    let ir35 = snap
        .tiers
        .iter()
        .find(|t| t.slug == "svc-ir35")
        .expect("merged svc-ir35");
    assert_eq!(ir35.weekday.count_raw, 4);
}

#[test]
fn single_service_with_duplicate_route_ids_emits_no_tiers() {
    let routes = vec![
        mk_route("r1", "IR35", "", Some("r1"), None, None, Some(1)),
        mk_route("r2", "IR35", "", Some("r2"), None, None, Some(2)),
    ];
    let snap = eval_direct_routes(routes, &[&[480.0, 540.0], &[510.0, 570.0]]);
    assert!(snap.tiers.is_empty());
}

#[test]
fn explicit_branded_service_keys_preserve_slugs_regardless_of_route_order() {
    let bart = eval_direct_routes(
        vec![
            mk_route(
                "01",
                "Yellow",
                "Antioch - SFIA",
                Some("yellow"),
                Some("Yellow Line"),
                Some("BART"),
                Some(1),
            ),
            mk_route(
                "02",
                "Yellow",
                "SFIA - Antioch",
                Some("yellow"),
                Some("Yellow Line"),
                Some("BART"),
                Some(1),
            ),
            mk_route(
                "03",
                "Red",
                "Richmond - Millbrae",
                Some("red"),
                Some("Red Line"),
                Some("BART"),
                Some(2),
            ),
        ],
        &[&[480.0, 500.0], &[520.0, 540.0], &[490.0, 510.0]],
    );
    assert_eq!(bart.tiers.len(), 2);
    let bart_slugs: Vec<&str> = bart.tiers.iter().map(|t| t.slug.as_str()).collect();
    assert!(bart_slugs.contains(&"svc-yellow"));
    assert!(bart_slugs.contains(&"svc-red"));

    let mta_fwd = eval_direct_routes(
        vec![
            mk_route(
                "6",
                "6",
                "6 Local",
                Some("6"),
                Some("6"),
                Some("Lexington Ave Local / Express"),
                Some(1),
            ),
            mk_route(
                "6X",
                "6X",
                "6 Express",
                Some("6"),
                Some("6"),
                Some("Lexington Ave Local / Express"),
                Some(2),
            ),
            mk_route("4", "4", "4 Express", Some("4"), Some("4"), None, Some(3)),
        ],
        &[&[480.0, 500.0], &[490.0], &[510.0]],
    );
    let mta_rev = eval_direct_routes(
        vec![
            mk_route(
                "6X",
                "6X",
                "6 Express",
                Some("6"),
                Some("6"),
                Some("Lexington Ave Local / Express"),
                Some(2),
            ),
            mk_route(
                "6",
                "6",
                "6 Local",
                Some("6"),
                Some("6"),
                Some("Lexington Ave Local / Express"),
                Some(1),
            ),
            mk_route("4", "4", "4 Express", Some("4"), Some("4"), None, Some(3)),
        ],
        &[&[490.0], &[480.0, 500.0], &[510.0]],
    );
    for snap in [&mta_fwd, &mta_rev] {
        assert_eq!(snap.tiers.len(), 2);
        let six = snap
            .tiers
            .iter()
            .find(|t| t.name == "6")
            .expect("merged 6 tier");
        assert_eq!(six.slug, "svc-6");
        assert_eq!(six.weekday.count_raw, 3);
    }
}

#[test]
fn shared_short_name_with_distinct_long_names_keeps_separate_cards_and_slugs() {
    let snap = eval_direct_routes(
        vec![
            mk_route(
                "r-jsq",
                "PATH",
                "Journal Square - 33rd Street",
                Some("r-jsq"),
                None,
                None,
                Some(1),
            ),
            mk_route(
                "r-hob",
                "PATH",
                "Hoboken - 33rd Street",
                Some("r-hob"),
                None,
                None,
                Some(2),
            ),
        ],
        &[&[480.0, 500.0], &[490.0, 510.0]],
    );
    assert_eq!(snap.tiers.len(), 2);
    let slugs: Vec<&str> = snap.tiers.iter().map(|t| t.slug.as_str()).collect();
    assert!(slugs.contains(&"svc-path-journal-square-33rd-street"));
    assert!(slugs.contains(&"svc-path-hoboken-33rd-street"));
}

#[test]
fn auto_tier_grouping_key_and_slug_allocator_unit_contracts() {
    use std::collections::{HashMap, HashSet};
    use waitgrade_core::service_lines::{
        allocate_auto_tier_slug, auto_tier_grouping_key, normalized_service_from_record,
    };

    let sbb_a =
        normalized_service_from_record("91-35-A", "IR35", "IR35", "91-35-A", "", "", "", "", 2);
    let sbb_b = normalized_service_from_record("91-35-B", " ir35 ", "ir35", "", "", "", "", "", 5);
    let ka = auto_tier_grouping_key("91-35-A", "91-35-A", &sbb_a);
    let kb = auto_tier_grouping_key("91-35-B", "", &sbb_b);
    assert_eq!(ka.bucket_key, kb.bucket_key);
    assert!(!ka.has_explicit_slug);
    assert_eq!(ka.slug_base, "IR35");

    let bart = normalized_service_from_record(
        "01",
        "Yellow",
        "Antioch",
        "yellow",
        "Yellow Line",
        "BART",
        "",
        "",
        1,
    );
    let kbart = auto_tier_grouping_key("01", "yellow", &bart);
    assert!(kbart.has_explicit_slug);
    assert_eq!(kbart.slug_base, "yellow");

    let mut counts = HashMap::new();
    counts.insert("svc-path".to_string(), 2);
    counts.insert("svc-yellow".to_string(), 1);
    let mut used = HashSet::new();

    assert_eq!(
        allocate_auto_tier_slug("yellow", Some("BART"), "Yellow Line", &counts, &mut used),
        "svc-yellow"
    );
    assert_eq!(
        allocate_auto_tier_slug(
            "PATH",
            Some("Journal Square - 33rd"),
            "PATH",
            &counts,
            &mut used
        ),
        "svc-path-journal-square-33rd"
    );
    assert_eq!(
        allocate_auto_tier_slug(
            "PATH",
            Some("Journal Square - 33rd"),
            "PATH",
            &counts,
            &mut used
        ),
        "svc-path-journal-square-33rd-2"
    );
}
