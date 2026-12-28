#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use waitgrade_core::shard_io::{write_shard_capnp, LoadedShard};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass,
};

pub const SYNTH_FEED_ID: &str = "synth-rail";
pub const SYNTH_AGENCY_NAME: &str = "Synthetic Corridor Rail Authority";
pub const SYNTH_REGION: &str = "syn-region";
pub const SYNTH_FEED_KIND: &str = "gtfs-static-regular";

pub const STOP_NORTH_HUB: &str = "north_hub";
pub const STOP_BROADWAY_WE: &str = "broadway_we";
pub const STOP_MID_CITY: &str = "mid_city";
pub const STOP_COLLEGE_PARK: &str = "college_park";
pub const STOP_SOUTH_HUB: &str = "south_hub";
pub const STOP_BRANCH_END: &str = "branch_end";

pub const SLUG_NORTH_HUB: &str = "synr-nhub";
pub const SLUG_BROADWAY_WE: &str = "synr-bway";
pub const SLUG_MID_CITY: &str = "synr-mid";
pub const SLUG_COLLEGE_PARK: &str = "synr-cpk";
pub const SLUG_SOUTH_HUB: &str = "synr-shub";
pub const SLUG_BRANCH_END: &str = "synr-bend";

fn make_stop(id: &str, code: &str, slug: &str, name: &str, lat: f64, lon: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.to_string(),
        code: Some(code.to_string()),
        slug: slug.to_string(),
        name: name.to_string(),
        lat,
        lon,
        tz_offset_min: None,
    }
}

fn make_route(
    id: &str,
    short: &str,
    long: &str,
    tier_slug: &str,
    tier_name: &str,
) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.to_string(),
        short_name: short.to_string(),
        long_name: long.to_string(),
        mode: ModeCode::Rail,
        tier_slug: Some(tier_slug.to_string()),
        tier_name: Some(tier_name.to_string()),
        tier_tagline: Some(format!("{tier_name} service")),
        service_key: Some("mainline".to_string()),
        display_short_name: Some("SynthRail".to_string()),
        display_long_name: Some("Mainline".to_string()),
        color: Some("#2563EB".to_string()),
        text_color: Some("#FFFFFF".to_string()),
        sort_rank: Some(1),
    }
}

fn trip(route_idx: u32, pattern_idx: u32, dep_off_idx: u32, t0: f64) -> CompactTripTuple {
    CompactTripTuple {
        route_idx,
        pattern_idx,
        dep_off_idx,
        t0,
        arr_off_idx: None,
    }
}

/// Builds a synthetic regional rail shard exercising local service, skip-stop express,
/// a weekend-only part-week stop, a sparse (<5% WD) excluded stop, and a cliff outer terminus.
pub fn build_corridor_shard() -> FeedScheduleShard {
    let mut weekday = Vec::new();
    // 34 local trips per direction every 30m from 06:00 (360) to 22:30 (1350).
    for k in 0..34u32 {
        let t0 = 360.0 + (k as f64) * 30.0;
        if k == 4 {
            // 1 sparse weekday-only stop (<5% of 41 max WD trips) -> excluded_from_floor.
            weekday.push(trip(0, 6, 3, t0));
            weekday.push(trip(0, 7, 4, t0));
        } else if k == 2 || k == 12 || k == 22 {
            // 3 sparse outer-terminus trips (~7.3% of max WD trips) -> kept in floor, WD F / WE — cliff.
            weekday.push(trip(0, 8, 5, t0));
            weekday.push(trip(0, 9, 6, t0));
        } else {
            weekday.push(trip(0, 0, 0, t0));
            weekday.push(trip(0, 1, 0, t0));
        }
    }
    // 7 skip-stop express trips per direction (AM + PM peak, faster than local).
    for t0 in [430.0, 460.0, 490.0, 1030.0, 1060.0, 1090.0, 1120.0] {
        weekday.push(trip(1, 2, 1, t0));
        weekday.push(trip(1, 3, 1, t0));
    }

    let mut weekend = Vec::new();
    // 16 weekend local trips per direction every 60m from 08:00 (480) to 23:00 (1380),
    // serving the weekend-only part-week stop (Broadway).
    for k in 0..16u32 {
        let t0 = 480.0 + (k as f64) * 60.0;
        weekend.push(trip(0, 4, 2, t0));
        weekend.push(trip(0, 5, 2, t0));
    }

    FeedScheduleShard {
        feed_id: SYNTH_FEED_ID.to_string(),
        name: SYNTH_AGENCY_NAME.to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: false,
        tz_offset_min: -480,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: TransferClass::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            make_stop(
                STOP_NORTH_HUB,
                "SYNR-NHUB",
                SLUG_NORTH_HUB,
                "North Hub",
                37.7764,
                -122.3943,
            ),
            make_stop(
                STOP_BROADWAY_WE,
                "SYNR-BWAY",
                SLUG_BROADWAY_WE,
                "Broadway",
                37.5877,
                -122.3626,
            ),
            make_stop(
                STOP_MID_CITY,
                "SYNR-MID",
                SLUG_MID_CITY,
                "Mid City",
                37.4430,
                -122.1649,
            ),
            make_stop(
                STOP_COLLEGE_PARK,
                "SYNR-CPK",
                SLUG_COLLEGE_PARK,
                "College Park",
                37.3422,
                -121.9146,
            ),
            make_stop(
                STOP_SOUTH_HUB,
                "SYNR-SHUB",
                SLUG_SOUTH_HUB,
                "South Hub",
                37.3297,
                -121.9020,
            ),
            make_stop(
                STOP_BRANCH_END,
                "SYNR-BEND",
                SLUG_BRANCH_END,
                "Branch End",
                37.0035,
                -121.5661,
            ),
        ],
        routes: vec![
            make_route("local", "L", "Local", "local", "Local"),
            make_route("express", "E", "Express", "express", "Express"),
        ],
        patterns: vec![
            vec![0, 2, 4],    // 0: local SB
            vec![4, 2, 0],    // 1: local NB
            vec![0, 4],       // 2: express SB (skip-stop)
            vec![4, 0],       // 3: express NB (skip-stop)
            vec![0, 1, 2, 4], // 4: weekend local SB (serves Broadway)
            vec![4, 2, 1, 0], // 5: weekend local NB (serves Broadway)
            vec![0, 2, 3, 4], // 6: sparse WD SB (serves College Park)
            vec![4, 3, 2, 0], // 7: sparse WD NB (serves College Park)
            vec![0, 2, 4, 5], // 8: sparse WD SB (extends to Branch End)
            vec![5, 4, 2, 0], // 9: sparse WD NB (starts at Branch End)
        ],
        pattern_flags: None,
        offsets: vec![
            vec![0.0, 25.0, 50.0],       // 0: local SB/NB
            vec![0.0, 35.0],             // 1: express SB/NB
            vec![0.0, 15.0, 30.0, 55.0], // 2: weekend local
            vec![0.0, 25.0, 45.0, 52.0], // 3: sparse WD College Park SB
            vec![0.0, 7.0, 27.0, 52.0],  // 4: sparse WD College Park NB
            vec![0.0, 25.0, 50.0, 80.0], // 5: sparse WD Branch End SB
            vec![0.0, 30.0, 55.0, 80.0], // 6: sparse WD Branch End NB
        ],
        weekday,
        saturday: weekend.clone(),
        sunday: weekend,
        transfers: Vec::new(),
    }
}

pub fn build_corridor_shard_bytes() -> Vec<u8> {
    let shard = build_corridor_shard();
    write_shard_capnp(&shard).expect("serialize synthetic corridor shard")
}

pub fn load_corridor_shard() -> LoadedShard {
    LoadedShard::from_bytes(&build_corridor_shard_bytes()).expect("load synthetic corridor shard")
}
