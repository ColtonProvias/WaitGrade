//! Width-adaptive access to the shard index lists introduced in schema v3.
//!
//! `patternStops` and the weekday, Saturday, and Sunday trip lists are unions of a
//! 16-bit form and a 32-bit form, following the same approach as `OffsetTable`.
//! The writer uses the 16-bit form whenever every index fits, so shards for feeds
//! below 65,536 routes, patterns, and stops keep their v2 layout. The readers here
//! hide the stored width and return every index as `u32`.

use crate::headway::js_round;
use crate::schedule_shard_capnp::{compact_trip, compact_trip_wide, feed_schedule_shard};
use crate::shard_io::SAME_ARR_OFFSET_SENTINEL;
use crate::types::{CompactTripTuple, FeedScheduleShard};

/// Flattened stop indexes for every pattern (`patternStops`).
#[derive(Clone, Copy)]
pub enum PatternStopsRef<'a> {
    U16(capnp::primitive_list::Reader<'a, u16>),
    U32(capnp::primitive_list::Reader<'a, u32>),
}

impl<'a> PatternStopsRef<'a> {
    pub fn read(stops: feed_schedule_shard::pattern_stops::Reader<'a>) -> capnp::Result<Self> {
        Ok(match stops.which()? {
            feed_schedule_shard::pattern_stops::U16(list) => Self::U16(list?),
            feed_schedule_shard::pattern_stops::U32(list) => Self::U32(list?),
        })
    }

    #[inline]
    pub fn len(&self) -> u32 {
        match self {
            Self::U16(l) => l.len(),
            Self::U32(l) => l.len(),
        }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline]
    pub fn get(&self, idx: u32) -> u32 {
        match self {
            Self::U16(l) => u32::from(l.get(idx)),
            Self::U32(l) => l.get(idx),
        }
    }
}

/// A single trip from either a 16-bit or a 32-bit trip list.
///
/// The getters mirror the generated `compact_trip::Reader` names so callers do not
/// depend on the stored width.
#[derive(Clone, Copy)]
pub enum TripRef<'a> {
    U16(compact_trip::Reader<'a>),
    U32(compact_trip_wide::Reader<'a>),
}

impl TripRef<'_> {
    #[inline]
    pub fn get_route_idx(self) -> u32 {
        match self {
            Self::U16(t) => u32::from(t.get_route_idx()),
            Self::U32(t) => t.get_route_idx(),
        }
    }

    #[inline]
    pub fn get_pattern_idx(self) -> u32 {
        match self {
            Self::U16(t) => u32::from(t.get_pattern_idx()),
            Self::U32(t) => t.get_pattern_idx(),
        }
    }

    #[inline]
    pub fn get_dep_offset_idx(self) -> u32 {
        match self {
            Self::U16(t) => t.get_dep_offset_idx(),
            Self::U32(t) => t.get_dep_offset_idx(),
        }
    }

    #[inline]
    pub fn get_arr_offset_idx(self) -> u32 {
        match self {
            Self::U16(t) => t.get_arr_offset_idx(),
            Self::U32(t) => t.get_arr_offset_idx(),
        }
    }

    #[inline]
    pub fn get_t0_tenths(self) -> i32 {
        match self {
            Self::U16(t) => t.get_t0_tenths(),
            Self::U32(t) => t.get_t0_tenths(),
        }
    }
}

/// A weekday, Saturday, or Sunday trip list.
#[derive(Clone, Copy)]
pub enum TripListRef<'a> {
    U16(capnp::struct_list::Reader<'a, compact_trip::Owned>),
    U32(capnp::struct_list::Reader<'a, compact_trip_wide::Owned>),
}

macro_rules! read_trip_list {
    ($name:ident, $day:ident) => {
        pub fn $name(list: feed_schedule_shard::$day::Reader<'a>) -> capnp::Result<Self> {
            Ok(match list.which()? {
                feed_schedule_shard::$day::U16(trips) => Self::U16(trips?),
                feed_schedule_shard::$day::U32(trips) => Self::U32(trips?),
            })
        }
    };
}

impl<'a> TripListRef<'a> {
    read_trip_list!(weekday, weekday);
    read_trip_list!(saturday, saturday);
    read_trip_list!(sunday, sunday);

    #[inline]
    pub fn len(&self) -> u32 {
        match self {
            Self::U16(l) => l.len(),
            Self::U32(l) => l.len(),
        }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline]
    pub fn get(&self, idx: u32) -> TripRef<'a> {
        match self {
            Self::U16(l) => TripRef::U16(l.get(idx)),
            Self::U32(l) => TripRef::U32(l.get(idx)),
        }
    }
}

/// Writes `patternStops` using 16-bit indexes when every stop index fits.
pub fn write_pattern_stops(
    builder: feed_schedule_shard::pattern_stops::Builder<'_>,
    patterns: &[Vec<usize>],
    len: u32,
) -> Result<(), String> {
    let max_u16 = usize::from(u16::MAX);
    let mut cursor: u32 = 0;
    if patterns.iter().flatten().all(|&s| s <= max_u16) {
        let mut list = builder.init_u16(len);
        for &s_idx in patterns.iter().flatten() {
            list.set(cursor, s_idx as u16);
            cursor += 1;
        }
    } else {
        let mut list = builder.init_u32(len);
        for &s_idx in patterns.iter().flatten() {
            let s_u32 =
                u32::try_from(s_idx).map_err(|_| "stop index exceeds u32 in patternStops")?;
            list.set(cursor, s_u32);
            cursor += 1;
        }
    }
    Ok(())
}

/// Returns `true` when every stop, route, and pattern index in `shard` fits the 16-bit
/// form, meaning the writer stores all of its index lists in the 16-bit layout.
pub fn shard_fits_u16(shard: &FeedScheduleShard) -> bool {
    let max_u16 = usize::from(u16::MAX);
    shard.patterns.iter().flatten().all(|&s| s <= max_u16)
        && [&shard.weekday, &shard.saturday, &shard.sunday]
            .iter()
            .all(|trips| trips_fit_u16(trips))
}

fn trips_fit_u16(trips: &[CompactTripTuple]) -> bool {
    let max_u16 = u32::from(u16::MAX);
    trips
        .iter()
        .all(|tr| tr.route_idx <= max_u16 && tr.pattern_idx <= max_u16)
}

fn encode_trips_u16(
    mut builder: capnp::struct_list::Builder<'_, compact_trip::Owned>,
    trips: &[CompactTripTuple],
) {
    for (i, tr) in trips.iter().enumerate() {
        let mut tb = builder.reborrow().get(i as u32);
        tb.set_route_idx(tr.route_idx as u16);
        tb.set_pattern_idx(tr.pattern_idx as u16);
        tb.set_dep_offset_idx(tr.dep_off_idx);
        tb.set_arr_offset_idx(tr.arr_off_idx.unwrap_or(SAME_ARR_OFFSET_SENTINEL));
        tb.set_t0_tenths(js_round(tr.t0 * 10.0) as i32);
    }
}

fn encode_trips_u32(
    mut builder: capnp::struct_list::Builder<'_, compact_trip_wide::Owned>,
    trips: &[CompactTripTuple],
) {
    for (i, tr) in trips.iter().enumerate() {
        let mut tb = builder.reborrow().get(i as u32);
        tb.set_route_idx(tr.route_idx);
        tb.set_pattern_idx(tr.pattern_idx);
        tb.set_dep_offset_idx(tr.dep_off_idx);
        tb.set_arr_offset_idx(tr.arr_off_idx.unwrap_or(SAME_ARR_OFFSET_SENTINEL));
        tb.set_t0_tenths(js_round(tr.t0 * 10.0) as i32);
    }
}

macro_rules! write_trip_list {
    ($name:ident, $day:ident) => {
        /// Writes one day's trips using 16-bit indexes when every route and pattern index fits.
        pub fn $name(builder: feed_schedule_shard::$day::Builder<'_>, trips: &[CompactTripTuple]) {
            let len = trips.len() as u32;
            if trips_fit_u16(trips) {
                encode_trips_u16(builder.init_u16(len), trips);
            } else {
                encode_trips_u32(builder.init_u32(len), trips);
            }
        }
    };
}

write_trip_list!(write_weekday, weekday);
write_trip_list!(write_saturday, saturday);
write_trip_list!(write_sunday, sunday);
