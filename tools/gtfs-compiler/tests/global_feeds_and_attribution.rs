//! Integration tests for Phase 3B global feeds (Japan/Switzerland/France/Germany),
//! extended GTFS `route_type` filtering, mixed CJK+Latin stop names, global IANA
//! timezones, ADR 0013 reserved-intercity transfers, and FeedLicense/attribution threading.

use std::collections::HashMap;
use std::io::Cursor;

use gtfs_compiler::assemble::{contains_mangled_non_ascii_run, title_case_if_all_caps};
use gtfs_compiler::config::{FeedBrandingConfig, FeedDataConfig, FeedLicense};
use gtfs_compiler::gtfs::{
    build_schedule_shard_with_filter, resolve_route_branding, route_type_to_mode, GtfsFeed,
    RouteFilter,
};
use gtfs_compiler::id_buckets::{SlimFeedMetaEntryOut, META_MAX_BYTES};
use gtfs_compiler::timezone::{iana_to_standard_offset_min, infer_tz_offset_from_coords};
use waitgrade_core::types::{DefaultServiceClass, ModeCode, ServiceDates, TransferClass};

fn build_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut cur = Cursor::new(Vec::new());
    {
        let mut zip = zip::ZipWriter::new(&mut cur);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, body) in files {
            zip.start_file(*name, opts).expect("start zip entry");
            std::io::Write::write_all(&mut zip, body).expect("write zip entry");
        }
        zip.finish().expect("finish zip");
    }
    cur.into_inner()
}

#[test]
fn extended_gtfs_route_types_filter_correctly_under_rail_only() {
    let filter = RouteFilter {
        rail_only: true,
        ..RouteFilter::default()
    };

    // Retained rail, metro, tram, and ferry types
    for rt in [
        "0", "1", "2", "4", "100", "101", "102", "109", "400", "401", "405", "409", "900", "901",
        "1000", "1200",
    ] {
        assert!(
            !filter.is_excluded("R1", "L1", rt),
            "expected route_type {rt} to be retained under rail_only"
        );
    }

    // Excluded bus, extended bus, aerial lift, and funicular types
    for rt in [
        "3", "6", "7", "11", "700", "701", "704", "715", "1300", "1301", "1400",
    ] {
        assert!(
            filter.is_excluded("R1", "B1", rt),
            "expected route_type {rt} to be excluded under rail_only"
        );
    }

    // Mode mapping covers extended GTFS families
    assert_eq!(route_type_to_mode("101", ModeCode::Rail), ModeCode::Hsr);
    assert_eq!(route_type_to_mode("102", ModeCode::Rail), ModeCode::Hsr);
    assert_eq!(route_type_to_mode("100", ModeCode::Rail), ModeCode::Rail);
    assert_eq!(route_type_to_mode("109", ModeCode::Rail), ModeCode::Rail);
    assert_eq!(route_type_to_mode("400", ModeCode::Rail), ModeCode::Metro);
    assert_eq!(route_type_to_mode("409", ModeCode::Rail), ModeCode::Metro);
    assert_eq!(route_type_to_mode("700", ModeCode::Rail), ModeCode::Bus);
    assert_eq!(route_type_to_mode("900", ModeCode::Rail), ModeCode::Lrt);
    assert_eq!(route_type_to_mode("1000", ModeCode::Rail), ModeCode::Ferry);
    assert_eq!(route_type_to_mode("1300", ModeCode::Rail), ModeCode::Lrt);
    assert_eq!(route_type_to_mode("1400", ModeCode::Rail), ModeCode::Lrt);
}

#[test]
fn cjk_mixed_latin_and_european_diacritics_are_not_flagged_as_mangled() {
    for valid in [
        "東京",
        "新宿",
        "京都",
        "東京Metro",
        "品川Seaside",
        "Zürich HB",
        "Genève",
        "München Hbf",
        "Friedrichstraße",
        "Paris Gare de Lyon",
        "Crémazie",
        "Édouard-Montpetit",
    ] {
        assert!(
            !contains_mangled_non_ascii_run(valid),
            "unexpected mangled flag on {valid}"
        );
        assert_eq!(title_case_if_all_caps(valid), valid);
    }

    // Genuine ASCII-split title-case mangling must still be detected
    for mangled in ["CrÉMazie", "MontréAl", "ÉDouard", "CÔTe", "UniversitÉ"] {
        assert!(
            contains_mangled_non_ascii_run(mangled),
            "expected mangled flag on {mangled}"
        );
    }
}

#[test]
fn global_iana_timezones_and_coords_resolve_japan_and_eu_offsets() {
    assert_eq!(iana_to_standard_offset_min("Asia/Tokyo"), Some(540));
    assert_eq!(iana_to_standard_offset_min("Europe/Zurich"), Some(60));
    assert_eq!(iana_to_standard_offset_min("Europe/Paris"), Some(60));
    assert_eq!(iana_to_standard_offset_min("Europe/Berlin"), Some(60));

    // Tokyo, Zürich, Paris, Berlin
    assert_eq!(infer_tz_offset_from_coords(35.6812, 139.7671), Some(540));
    assert_eq!(infer_tz_offset_from_coords(47.3779, 8.5402), Some(60));
    assert_eq!(infer_tz_offset_from_coords(48.8443, 2.3744), Some(60));
    assert_eq!(infer_tz_offset_from_coords(52.5251, 13.3694), Some(60));
}

#[test]
fn bom_calendar_dates_only_parent_station_and_cjk_empty_short_name() {
    let bom = b"\xEF\xBB\xBF";
    let mut agency = bom.to_vec();
    agency.extend_from_slice(
        b"agency_id,agency_name,agency_url,agency_timezone\n\
          TOEI,Toei,https://www.kotsu.metro.tokyo.jp/,Asia/Tokyo\n",
    );
    let mut routes = bom.to_vec();
    routes.extend_from_slice(
        "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n\
         E,,都営大江戸線,401,CF3366,FFFFFF\n\
         B,Bus1,Local Bus,700,0000FF,FFFFFF\n\
         L,Lift1,Ropeway,1300,00AA00,FFFFFF\n\
         F,Fun1,Cable,1400,AA0000,FFFFFF\n"
            .as_bytes(),
    );
    let stops = "\
        stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n\
        P_SHINJUKU,新宿,35.6896,139.7006,1,\n\
        SHINJUKU_1,新宿 1番線,35.6896,139.7006,0,P_SHINJUKU\n\
        P_TOKYO,東京,35.6812,139.7671,1,\n\
        TOKYO_1,東京 1番線,35.6812,139.7671,0,P_TOKYO\n";
    // calendar_dates.txt only (no calendar.txt)
    let calendar_dates = "\
        service_id,date,exception_type\n\
        WD,20261209,1\n\
        SAT,20261212,1\n\
        SUN,20261213,1\n";
    let trips = "\
        route_id,service_id,trip_id\n\
        E,WD,T1\n\
        B,WD,T_BUS\n\
        L,WD,T_LIFT\n\
        F,WD,T_FUN\n";
    let stop_times = "\
        trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
        T1,08:00:00,08:00:00,SHINJUKU_1,1\n\
        T1,08:12:00,08:12:00,TOKYO_1,2\n\
        T_BUS,08:05:00,08:05:00,SHINJUKU_1,1\n\
        T_BUS,08:25:00,08:25:00,TOKYO_1,2\n\
        T_LIFT,08:10:00,08:10:00,SHINJUKU_1,1\n\
        T_LIFT,08:20:00,08:20:00,TOKYO_1,2\n\
        T_FUN,08:15:00,08:15:00,SHINJUKU_1,1\n\
        T_FUN,08:25:00,08:25:00,TOKYO_1,2\n";

    let zip = build_zip(&[
        ("agency.txt", &agency),
        ("routes.txt", &routes),
        ("stops.txt", stops.as_bytes()),
        ("calendar_dates.txt", calendar_dates.as_bytes()),
        ("trips.txt", trips.as_bytes()),
        ("stop_times.txt", stop_times.as_bytes()),
    ]);

    let filter = RouteFilter {
        rail_only: true,
        ..RouteFilter::default()
    };
    let feed = GtfsFeed::from_zip_bytes_with_filter("Toei Test", &zip, &filter).expect("parse zip");
    assert_eq!(feed.agency_timezone.as_deref(), Some("Asia/Tokyo"));
    assert_eq!(feed.trips.len(), 1);
    assert!(feed.trips.contains_key("T1"));
    assert_eq!(
        feed.stop_to_canon.get("SHINJUKU_1").map(String::as_str),
        Some("P_SHINJUKU")
    );
    assert_eq!(
        feed.stop_to_canon.get("TOKYO_1").map(String::as_str),
        Some("P_TOKYO")
    );

    let rep = feed.pick_representative_dates("2026-12-09");
    assert_eq!(rep.weekday.date, "2026-12-09");
    assert_eq!(rep.weekday.trip_count, 1);

    let shard = build_schedule_shard_with_filter(
        "toei-rail",
        "Toei Subway",
        ModeCode::Metro,
        true,
        540,
        &feed,
        &rep,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
        &filter,
        &HashMap::new(),
    )
    .expect("build shard");
    assert_eq!(shard.tz_offset_min, 540);
    assert_eq!(shard.stops.len(), 2);
    assert_eq!(shard.routes.len(), 1);
    assert_eq!(shard.routes[0].mode, ModeCode::Metro);

    let brand_cfg = FeedBrandingConfig {
        prefer_long_name: Some(true),
        ..Default::default()
    };
    let resolved = resolve_route_branding(
        "E",
        "",
        "都営大江戸線",
        "CF3366",
        "FFFFFF",
        Some(&brand_cfg),
    );
    assert_eq!(resolved.short_name, "都営大江戸線");
    assert_eq!(resolved.color, "#CF3366");
}

#[test]
fn feed_license_attribution_and_reserved_intercity_deserialize_while_meta_stays_slim() {
    let raw = serde_json::json!({
        "id": "fr-sncf",
        "file": "fr-sncf.zip",
        "name": "SNCF Intercités & TGV",
        "mode": "HSR",
        "region": "france",
        "defaultCity": "Paris, France",
        "defaultLocode": "FRPAR",
        "tzOffsetMin": 60,
        "railOnly": true,
        "defaultAllowTransfers": true,
        "defaultServiceClass": "intercity",
        "transferClass": "reserved-intercity",
        "minGuaranteedConnMin": 30,
        "agencyName": "SNCF Voyageurs",
        "agencyUrl": "https://www.sncf-voyageurs.com/",
        "termsUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
        "licenseName": "ODbL 1.0",
        "attributionText": "Data © SNCF Voyageurs (ODbL 1.0).",
        "license": {
            "name": "ODbL 1.0",
            "url": "https://opendatacommons.org/licenses/odbl/1-0/",
            "spdx": "ODbL-1.0"
        },
        "attribution": "SNCF Voyageurs — Open Data",
        "feedKind": "gtfs-static-regular",
        "coverage": {
            "includedSummary": "TGV and Intercités rail services.",
            "excludedSummary": "Regional TER and local buses.",
            "excludesLocalBus": true
        }
    });

    let cfg: FeedDataConfig = serde_json::from_value(raw).expect("deserialize FeedDataConfig");
    assert_eq!(
        cfg.default_service_class,
        Some(DefaultServiceClass::Intercity)
    );
    assert_eq!(cfg.transfer_class, Some(TransferClass::ReservedIntercity));
    assert_eq!(cfg.min_guaranteed_conn_min, Some(30));
    assert_eq!(
        cfg.license,
        Some(FeedLicense {
            name: "ODbL 1.0".to_string(),
            url: "https://opendatacommons.org/licenses/odbl/1-0/".to_string(),
            spdx: Some("ODbL-1.0".to_string()),
        })
    );
    assert_eq!(
        cfg.attribution.as_deref(),
        Some("SNCF Voyageurs — Open Data")
    );

    // Verify SlimFeedMetaEntryOut intentionally omits license/attribution fields
    let dates = ServiceDates {
        weekday: "2026-12-09".to_string(),
        saturday: "2026-12-12".to_string(),
        sunday: "2026-12-13".to_string(),
    };
    let slim = SlimFeedMetaEntryOut {
        name: &cfg.name,
        dates: &dates,
        stop_count: 100,
        trip_count: 500,
        region: Some(&cfg.region),
        mode: Some(cfg.mode),
        feed_kind: Some(&cfg.feed_kind),
        agency_name: Some(&cfg.agency_name),
    };
    let slim_json = serde_json::to_value(&slim).expect("serialize slim meta");
    assert!(slim_json.get("license").is_none());
    assert!(slim_json.get("attribution").is_none());
    assert!(serde_json::to_vec(&slim_json).expect("bytes").len() < META_MAX_BYTES);
}
