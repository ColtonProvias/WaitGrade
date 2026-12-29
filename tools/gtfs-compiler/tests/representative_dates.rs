mod fixture_support;

use fixture_support::build_zip;
use gtfs_compiler::gtfs::{GtfsFeed, RouteFilter};

const BASE_STOPS: &str = "\
stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
S1,Central,50.1109,8.6821,0,
S2,North,50.1209,8.6921,0,
";

const BASE_ROUTES: &str = "\
route_id,route_short_name,route_long_name,route_type,route_color,route_text_color
ICE1,ICE 1,Main Line,2,EC0016,FFFFFF
";

#[test]
fn pass2_preselection_avoids_boxing_day_saturday() {
    let zip = build_zip(&[
        ("stops.txt", BASE_STOPS),
        ("routes.txt", BASE_ROUTES),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
             SAT_SVC,0,0,0,0,0,1,0,20261201,20270131\n",
        ),
        (
            "trips.txt",
            "route_id,service_id,trip_id,direction_id\n\
             ICE1,SAT_SVC,T_SAT_1,0\n\
             ICE1,SAT_SVC,T_SAT_2,1\n",
        ),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
             T_SAT_1,08:00:00,08:00:00,S1,1\n\
             T_SAT_1,08:20:00,08:20:00,S2,2\n\
             T_SAT_2,09:00:00,09:00:00,S2,1\n\
             T_SAT_2,09:20:00,09:20:00,S1,2\n",
        ),
    ]);

    let feed = GtfsFeed::from_zip_bytes_for_date(
        "de-test",
        &zip,
        &RouteFilter::default(),
        false,
        "2026-12-28",
    )
    .expect("parse feed");
    let rep = feed.preselected_rep_dates().expect("preselected rep dates");
    assert_eq!(rep.saturday.date, "2026-12-19");
    assert_eq!(rep.saturday.trip_count, 2);
    assert_eq!(feed.trips.len(), 2);
    assert!(feed.trips.contains_key("T_SAT_1"));
    assert!(feed.trips.contains_key("T_SAT_2"));
}

#[test]
fn pass2_pruning_avoids_high_churn_service_swap_wednesday() {
    let zip = build_zip(&[
        ("stops.txt", BASE_STOPS),
        ("routes.txt", BASE_ROUTES),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
             WD_A,0,0,1,0,0,0,0,20261001,20261130\n\
             WD_B,0,0,1,0,0,0,0,20261001,20261130\n",
        ),
        (
            "calendar_dates.txt",
            "service_id,date,exception_type\n\
             WD_B,20261021,2\n\
             WD_SWAP,20261021,1\n",
        ),
        (
            "trips.txt",
            "route_id,service_id,trip_id,direction_id\n\
             ICE1,WD_A,T_A,0\n\
             ICE1,WD_B,T_B,1\n\
             ICE1,WD_SWAP,T_SWAP,1\n",
        ),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
             T_A,08:00:00,08:00:00,S1,1\n\
             T_A,08:20:00,08:20:00,S2,2\n\
             T_B,08:30:00,08:30:00,S2,1\n\
             T_B,08:50:00,08:50:00,S1,2\n\
             T_SWAP,08:45:00,08:45:00,S2,1\n\
             T_SWAP,09:05:00,09:05:00,S1,2\n",
        ),
    ]);

    let feed = GtfsFeed::from_zip_bytes_for_date(
        "swap-test",
        &zip,
        &RouteFilter::default(),
        false,
        "2026-10-22",
    )
    .expect("parse feed");
    let rep = feed.preselected_rep_dates().expect("preselected rep dates");
    assert_eq!(rep.weekday.date, "2026-10-28");
    assert_eq!(rep.weekday.trip_count, 2);
    assert!(feed.trips.contains_key("T_A"));
    assert!(feed.trips.contains_key("T_B"));
    assert!(!feed.trips.contains_key("T_SWAP"));
}
