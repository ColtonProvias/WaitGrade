//! Deterministic `insta` golden JSON snapshot tests covering `mini_gtfs.zip`,
//! ADR 0010 entity ID bucketing stability, ADR 0013 transfer classes, and
//! `<= 75m` opposite-side frequent-bus stop pairing.

use std::collections::HashMap;
use std::fs;

use gtfs_compiler::bus_stop_pairing::pair_opposite_side_bus_stops;
use gtfs_compiler::config::{CoverageSummaryConfig, FeedDataConfig, FrequentBusConfig, RegionId};
use gtfs_compiler::gtfs::{
    build_schedule_shard_with_options, GtfsFeed, RouteFilter, ScheduleShardOptions,
};
use gtfs_compiler::id_buckets::id_bucket_hex;
use gtfs_compiler::registry::{AliasNamespace, EntityKind, EntityRegistry};
use serde_json::json;
use waitgrade_core::entity_id::encode_entity_id;
use waitgrade_core::types::{DefaultServiceClass, ModeCode, TransferClass, TransferKind};

mod fixture_support;

use fixture_support::{build_zip, repo_root, TempDirGuard};

#[test]
fn mini_gtfs_shard_golden_snapshot() {
    let _tmp = TempDirGuard::new("mini-golden");
    let zip_path = repo_root().join("tests/fixtures/mini_gtfs.zip");
    let bytes = fs::read(&zip_path).expect("read mini_gtfs.zip");
    let filter = RouteFilter::default();
    let feed = GtfsFeed::from_zip_bytes_with_filter("Caltrain Mini Fixture", &bytes, &filter)
        .expect("parse mini_gtfs.zip");
    let rep_dates = feed.pick_representative_dates("2026-12-09");
    let empty_map = HashMap::new();
    let shard = build_schedule_shard_with_options(
        "caltrain",
        "Caltrain Mini Fixture",
        ModeCode::Rail,
        true,
        -480,
        ScheduleShardOptions {
            default_service_class: DefaultServiceClass::Regional,
            ..Default::default()
        },
        &feed,
        &rep_dates,
        &empty_map,
        &empty_map,
        &empty_map,
        &filter,
        &HashMap::new(),
    )
    .expect("build mini_gtfs shard");

    let summary = json!({
        "feedId": shard.feed_id,
        "defaultMode": shard.default_mode,
        "defaultServiceClass": shard.default_service_class,
        "transferClass": shard.transfer_class,
        "dates": shard.dates,
        "stops": shard.stops.iter().map(|s| json!({
            "id": s.id,
            "slug": s.slug,
            "name": s.name,
            "lat": s.lat,
            "lon": s.lon,
        })).collect::<Vec<_>>(),
        "routes": shard.routes.iter().map(|r| json!({
            "id": r.id,
            "shortName": r.short_name,
            "mode": r.mode,
        })).collect::<Vec<_>>(),
        "weekdayTrips": shard.weekday.len(),
        "saturdayTrips": shard.saturday.len(),
        "sundayTrips": shard.sunday.len(),
    });
    insta::assert_json_snapshot!("mini_gtfs_shard_summary", summary);
}

#[test]
fn adr_0010_entity_id_bucket_stability_snapshot() {
    let mut reg = EntityRegistry::new();
    // Valid RFC 4122 UUIDv4 bytes (version nibble 4, variant nibble 8).
    let sample_bytes: [u8; 16] = [
        0x11, 0x11, 0x11, 0x11, 0x22, 0x22, 0x43, 0x33, 0x84, 0x44, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55,
    ];
    let entity_id = encode_entity_id(sample_bytes);
    let reg_id = RegionId::parse("bay-area").expect("region id");
    let metro_id = reg.resolve_or_mint_metro(reg_id, "sf", "San Francisco");
    let snapshot = json!({
        "sampleEntityId": entity_id,
        "sampleBucketHex": id_bucket_hex(&entity_id),
        "legacySlugBucketHex": id_bucket_hex("ussfo"),
        "aliasNamespace": format!("{:?}", AliasNamespace::LegacySlug),
        "entityKind": format!("{:?}", EntityKind::Metro),
        "mintedLen": metro_id.len(),
    });
    insta::assert_json_snapshot!("adr_0010_id_stability", snapshot);
}

#[test]
fn adr_0013_transfer_policy_enums_snapshot() {
    let snapshot = json!({
        "transferClasses": [
            TransferClass::OpenTurnUpAndGo,
            TransferClass::GatedCrossAgency,
            TransferClass::ReservedIntercity,
        ],
        "transferKinds": [
            TransferKind::InStation,
            TransferKind::SameComplex,
            TransferKind::StreetWalk,
        ],
    });
    insta::assert_json_snapshot!("adr_0013_transfer_enums", snapshot);
}

#[test]
fn frequent_bus_opposite_side_pairing_golden_snapshot() {
    let zip = build_zip(&[
        ("agency.txt", "agency_id,agency_name,agency_url,agency_timezone\nA,Test,https://example.com,America/New_York\n"),
        ("stops.txt", "stop_id,stop_name,stop_lat,stop_lon\nN1,Main St & 1st Ave,40.7500,-73.9900\nS1,Main St & 1st Ave,40.7503,-73.9900\nN2,Main St & 2nd Ave,40.7550,-73.9900\nS2,Main St & 2nd Ave,40.7553,-73.9900\n"),
        ("routes.txt", "route_id,route_short_name,route_long_name,route_type\nR1,1,Main Crosstown,3\n"),
        ("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20261231\n"),
        ("trips.txt", "route_id,service_id,trip_id,direction_id\nR1,WD,T0,0\nR1,WD,T1,1\n"),
        ("stop_times.txt", "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT0,08:00:00,08:00:00,N1,1\nT0,08:05:00,08:05:00,N2,2\nT1,08:00:00,08:00:00,S2,1\nT1,08:05:00,08:05:00,S1,2\n"),
    ]);
    let cfg = FeedDataConfig {
        id: "test-bus".into(),
        file: "test-bus.zip".into(),
        url: None,
        name: "Test Bus".into(),
        mode: ModeCode::Bus,
        region: RegionId::parse("northeast").expect("region"),
        default_city: "Metro".into(),
        default_locode: "USMET".into(),
        tz_offset_min: -300,
        code_prefix: None,
        rail_only: false,
        exclude_route_types: None,
        include_route_ids: None,
        include_route_short_names: None,
        brt_route_ids: None,
        brt_route_id_prefixes: None,
        brt_route_short_names: None,
        frequent_buses: Some(FrequentBusConfig {
            enabled: true,
            opposite_side_pair_max_meters: 75.0,
            ..Default::default()
        }),
        auth: None,
        merge_transfers: None,
        merge_directional_stops: Some(true),
        stop_merges: None,
        auto_index_rail: true,
        default_allow_transfers: true,
        is_multi_timezone: None,
        default_service_class: Some(DefaultServiceClass::Urban),
        transfer_class: None,
        min_guaranteed_conn_min: None,
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: "Test Bus".into(),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".into(),
        terms_url: "https://example.org/terms".into(),
        license_name: "Open Data".into(),
        attribution_text: "Test fixture.".into(),
        license: None,
        attribution: None,
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: None,
        public_comment_label: None,
        rider_advocacy_url: None,
        rider_advocacy_label: None,
        feed_kind: "gtfs".into(),
        coverage: CoverageSummaryConfig {
            included_summary: "Frequent bus".into(),
            excluded_summary: "None".into(),
            excludes_local_bus: false,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    };
    let filter = RouteFilter::from_feed_config(&cfg);
    let mut feed =
        GtfsFeed::from_zip_bytes_with_filter("Test Bus", &zip, &filter).expect("parse bus zip");
    let paired_count = pair_opposite_side_bus_stops(&mut feed, &cfg, &filter);
    let mut stop_parents: Vec<_> = feed
        .stops
        .iter()
        .map(|(id, s)| (id.clone(), s.parent_station.clone()))
        .collect();
    stop_parents.sort();
    let snapshot = json!({
        "pairedCount": paired_count,
        "stopParents": stop_parents,
    });
    insta::assert_json_snapshot!("frequent_bus_pairing_75m", snapshot);
}

#[test]
fn frequencies_gtfs_shard_golden_snapshot() {
    let zip = build_zip(&[
        ("agency.txt", "agency_id,agency_name,agency_url,agency_timezone\nA,Metro,https://example.org,America/Los_Angeles\n"),
        ("stops.txt", "stop_id,stop_name,stop_lat,stop_lon\nS1,Origin,37.70,-122.40\nS2,End,37.80,-122.40\n"),
        ("routes.txt", "route_id,route_short_name,route_long_name,route_type\nR1,Blue,Blue Line,1\n"),
        ("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20270331\n"),
        ("trips.txt", "route_id,service_id,trip_id\nR1,WD,T1\n"),
        ("stop_times.txt", "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,06:00:00,06:00:00,S1,1\nT1,06:15:00,06:15:00,S2,2\n"),
        ("frequencies.txt", "trip_id,start_time,end_time,headway_secs,exact_times\nT1,06:00:00,08:00:00,900,1\n"),
    ]);
    let filter = RouteFilter::default();
    let feed =
        GtfsFeed::from_zip_bytes_for_date("Freq Fixture", &zip, &filter, false, "2026-12-09")
            .expect("parse frequencies fixture");
    let rep_dates = feed
        .preselected_rep_dates()
        .expect("preselected rep dates")
        .clone();
    let empty_map = HashMap::new();
    let shard = build_schedule_shard_with_options(
        "freq-fixture",
        "Freq Fixture",
        ModeCode::Metro,
        true,
        -480,
        ScheduleShardOptions {
            default_service_class: DefaultServiceClass::Urban,
            ..Default::default()
        },
        &feed,
        &rep_dates,
        &empty_map,
        &empty_map,
        &empty_map,
        &filter,
        &HashMap::new(),
    )
    .expect("build frequencies fixture shard");

    let summary = json!({
        "feedId": shard.feed_id,
        "dates": shard.dates,
        "calendarEndDate": shard.calendar_end_date,
        "patternCount": shard.patterns.len(),
        "offsetCount": shard.offsets.len(),
        "weekdayTrips": shard.weekday.len(),
        "firstT0": shard.weekday.first().map(|t| t.t0),
        "lastT0": shard.weekday.last().map(|t| t.t0),
    });
    insta::assert_json_snapshot!("frequencies_gtfs_shard_summary", summary);
}
