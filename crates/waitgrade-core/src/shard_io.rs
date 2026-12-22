use std::collections::{HashMap, HashSet};

use capnp::message::ReaderOptions;
use capnp::serialize;

use crate::headway::js_round;
use crate::schedule_shard_capnp::{feed_schedule_shard, offset_table};
use crate::service_lines::{hub_transfer_penalty_min, normalized_service_from_record};
use crate::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass,
};

pub const SAME_ARR_OFFSET_SENTINEL: u32 = u32::MAX;
pub const SHARD_SCHEMA_VERSION: u16 = 2;
/// Pattern stop flag bit indicating boarding is prohibited (`pickup_type == 1`).
pub const STOP_FLAG_NO_PICKUP: u8 = 1 << 0;
/// Pattern stop flag bit indicating alighting is prohibited (`drop_off_type == 1`).
pub const STOP_FLAG_NO_DROPOFF: u8 = 1 << 1;

fn opt_non_empty(s: &str) -> Option<String> {
    if s.is_empty() {
        None
    } else {
        Some(s.to_string())
    }
}

pub fn write_shard_capnp(shard: &FeedScheduleShard) -> Result<Vec<u8>, String> {
    let mut message = capnp::message::Builder::new_default();
    {
        let mut root = message.init_root::<feed_schedule_shard::Builder<'_>>();
        root.set_schema_version(SHARD_SCHEMA_VERSION);
        root.set_feed_id(&shard.feed_id);
        root.set_name(&shard.name);
        root.set_default_mode(shard.default_mode.to_capnp());
        root.set_allow_transfers(shard.allow_transfers);
        root.set_tz_offset_min(shard.tz_offset_min);
        root.set_is_multi_timezone(shard.is_multi_timezone);
        root.set_default_service_class(shard.default_service_class.to_capnp());
        root.set_transfer_class(shard.transfer_class.to_capnp());
        root.set_min_guaranteed_conn_min(shard.min_guaranteed_conn_min);
        root.set_calendar_end_date(shard.calendar_end_date.as_deref().unwrap_or(""));

        {
            let mut dates = root.reborrow().init_dates();
            dates.set_weekday(&shard.dates.weekday);
            dates.set_saturday(&shard.dates.saturday);
            dates.set_sunday(&shard.dates.sunday);
        }

        {
            let mut stops = root.reborrow().init_stops(
                u32::try_from(shard.stops.len()).map_err(|_| "too many stops for Cap'n Proto")?,
            );
            for (i, st) in shard.stops.iter().enumerate() {
                let mut sb = stops.reborrow().get(i as u32);
                sb.set_id(&st.id);
                sb.set_slug(&st.slug);
                sb.set_code(st.code.as_deref().unwrap_or(""));
                sb.set_name(&st.name);
                sb.set_lat_e5(js_round(st.lat * 100_000.0) as i32);
                sb.set_lon_e5(js_round(st.lon * 100_000.0) as i32);
                if let Some(tz) = st.tz_offset_min {
                    sb.set_has_tz_offset(true);
                    sb.set_tz_offset_min(tz);
                } else {
                    sb.set_has_tz_offset(false);
                    sb.set_tz_offset_min(0);
                }
            }
        }

        {
            let mut routes = root.reborrow().init_routes(
                u32::try_from(shard.routes.len()).map_err(|_| "too many routes for Cap'n Proto")?,
            );
            for (i, rt) in shard.routes.iter().enumerate() {
                let mut rb = routes.reborrow().get(i as u32);
                rb.set_id(&rt.id);
                rb.set_short_name(&rt.short_name);
                rb.set_long_name(&rt.long_name);
                rb.set_mode(rt.mode.to_capnp());
                rb.set_tier_slug(rt.tier_slug.as_deref().unwrap_or(""));
                rb.set_tier_name(rt.tier_name.as_deref().unwrap_or(""));
                rb.set_tier_tagline(rt.tier_tagline.as_deref().unwrap_or(""));
                rb.set_service_key(rt.service_key.as_deref().unwrap_or(""));
                rb.set_display_short_name(rt.display_short_name.as_deref().unwrap_or(""));
                rb.set_display_long_name(rt.display_long_name.as_deref().unwrap_or(""));
                rb.set_color(rt.color.as_deref().unwrap_or(""));
                rb.set_text_color(rt.text_color.as_deref().unwrap_or(""));
                rb.set_sort_rank(rt.sort_rank.unwrap_or(999));
            }
        }

        {
            let mut pat_starts = root
                .reborrow()
                .init_pattern_starts((shard.patterns.len() + 1) as u32);
            let mut cursor: u32 = 0;
            for (i, pat) in shard.patterns.iter().enumerate() {
                pat_starts.set(i as u32, cursor);
                cursor += u32::try_from(pat.len())
                    .map_err(|_| "pattern length overflow for Cap'n Proto")?;
            }
            pat_starts.set(shard.patterns.len() as u32, cursor);

            let mut pat_stops = root.reborrow().init_pattern_stops(cursor);
            let mut stop_cursor: u32 = 0;
            for pat in &shard.patterns {
                for &s_idx in pat {
                    let s_u16 = u16::try_from(s_idx)
                        .map_err(|_| "stop index exceeds u16 in patternStops")?;
                    pat_stops.set(stop_cursor, s_u16);
                    stop_cursor += 1;
                }
            }

            if let Some(flag_pats) = &shard.pattern_flags {
                if flag_pats.len() == shard.patterns.len()
                    && flag_pats.iter().flatten().any(|&b| b != 0)
                {
                    let mut pat_flags = root.reborrow().init_pattern_stop_flags(cursor);
                    let mut flag_cursor: u32 = 0;
                    for (p_idx, pat) in shard.patterns.iter().enumerate() {
                        let fpat = &flag_pats[p_idx];
                        if fpat.len() != pat.len() {
                            return Err(format!(
                                "patternFlags[{p_idx}] len {} != pattern len {}",
                                fpat.len(),
                                pat.len()
                            ));
                        }
                        for &b in fpat {
                            pat_flags.set(flag_cursor, b);
                            flag_cursor += 1;
                        }
                    }
                }
            }
        }

        {
            let total_off_vals: usize = shard.offsets.iter().map(Vec::len).sum();
            let mut flat_tenths: Vec<i32> = Vec::with_capacity(total_off_vals);
            let mut fits_i16 = true;
            for off_vec in &shard.offsets {
                for &v in off_vec {
                    let tenths = js_round(v * 10.0) as i32;
                    if tenths < i16::MIN as i32 || tenths > i16::MAX as i32 {
                        fits_i16 = false;
                    }
                    flat_tenths.push(tenths);
                }
            }

            let mut off_tbl = root.reborrow().init_offsets();
            let mut starts = off_tbl
                .reborrow()
                .init_starts((shard.offsets.len() + 1) as u32);
            let mut cursor: u32 = 0;
            for (i, off_vec) in shard.offsets.iter().enumerate() {
                starts.set(i as u32, cursor);
                cursor += off_vec.len() as u32;
            }
            starts.set(shard.offsets.len() as u32, cursor);

            let values = off_tbl.init_values();
            if fits_i16 {
                let mut list = values.init_i16_tenths(flat_tenths.len() as u32);
                for (i, &val) in flat_tenths.iter().enumerate() {
                    list.set(i as u32, val as i16);
                }
            } else {
                let mut list = values.init_i32_tenths(flat_tenths.len() as u32);
                for (i, &val) in flat_tenths.iter().enumerate() {
                    list.set(i as u32, val);
                }
            }
        }

        fn encode_trips(
            trips: &[CompactTripTuple],
            mut builder: capnp::struct_list::Builder<
                '_,
                crate::schedule_shard_capnp::compact_trip::Owned,
            >,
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

        encode_trips(
            &shard.weekday,
            root.reborrow().init_weekday(shard.weekday.len() as u32),
        );
        encode_trips(
            &shard.saturday,
            root.reborrow().init_saturday(shard.saturday.len() as u32),
        );
        encode_trips(
            &shard.sunday,
            root.reborrow().init_sunday(shard.sunday.len() as u32),
        );
    }

    Ok(serialize::write_message_to_words(&message))
}

pub fn read_shard_capnp(bytes: &[u8]) -> Result<FeedScheduleShard, String> {
    let loaded = LoadedShard::from_bytes(bytes)?;
    loaded.to_owned_shard()
}

pub enum OffsetValuesRef<'a> {
    I16(capnp::primitive_list::Reader<'a, i16>),
    I32(capnp::primitive_list::Reader<'a, i32>),
}

impl<'a> OffsetValuesRef<'a> {
    #[inline]
    pub fn len(&self) -> u32 {
        match self {
            Self::I16(l) => l.len(),
            Self::I32(l) => l.len(),
        }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline]
    pub fn get_i32(&self, idx: u32) -> i32 {
        match self {
            Self::I16(l) => l.get(idx) as i32,
            Self::I32(l) => l.get(idx),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum DayKind {
    Weekday,
    Saturday,
    Sunday,
}

pub struct ShardView<'a> {
    root: feed_schedule_shard::Reader<'a>,
    stops: capnp::struct_list::Reader<'a, crate::schedule_shard_capnp::stop_record::Owned>,
    routes: capnp::struct_list::Reader<'a, crate::schedule_shard_capnp::route_record::Owned>,
    pat_starts: capnp::primitive_list::Reader<'a, u32>,
    pat_stops: capnp::primitive_list::Reader<'a, u16>,
    pat_stop_flags: Option<capnp::primitive_list::Reader<'a, u8>>,
    off_starts: capnp::primitive_list::Reader<'a, u32>,
    off_vals: OffsetValuesRef<'a>,
    weekday: capnp::struct_list::Reader<'a, crate::schedule_shard_capnp::compact_trip::Owned>,
    saturday: capnp::struct_list::Reader<'a, crate::schedule_shard_capnp::compact_trip::Owned>,
    sunday: capnp::struct_list::Reader<'a, crate::schedule_shard_capnp::compact_trip::Owned>,
}

impl<'a> ShardView<'a> {
    #[inline]
    pub fn num_stops(&self) -> usize {
        self.stops.len() as usize
    }

    #[inline]
    pub fn stop(&self, idx: usize) -> crate::schedule_shard_capnp::stop_record::Reader<'a> {
        self.stops.get(idx as u32)
    }

    #[inline]
    pub fn stop_lat(&self, idx: usize) -> f64 {
        self.stops.get(idx as u32).get_lat_e5() as f64 / 100_000.0
    }

    #[inline]
    pub fn stop_lon(&self, idx: usize) -> f64 {
        self.stops.get(idx as u32).get_lon_e5() as f64 / 100_000.0
    }

    #[inline]
    pub fn stop_tz_offset_min(&self, idx: usize) -> Option<i16> {
        let st = self.stops.get(idx as u32);
        if st.get_has_tz_offset() {
            Some(st.get_tz_offset_min())
        } else {
            None
        }
    }

    #[inline]
    pub fn num_routes(&self) -> usize {
        self.routes.len() as usize
    }

    #[inline]
    pub fn route(&self, idx: u16) -> crate::schedule_shard_capnp::route_record::Reader<'a> {
        self.routes.get(idx as u32)
    }

    #[inline]
    pub fn num_patterns(&self) -> usize {
        self.pat_starts.len().saturating_sub(1) as usize
    }

    #[inline]
    pub fn pattern_range(&self, pat_idx: usize) -> (u32, u32) {
        (
            self.pat_starts.get(pat_idx as u32),
            self.pat_starts.get(pat_idx as u32 + 1),
        )
    }

    #[inline]
    pub fn pattern_len(&self, pat_idx: usize) -> usize {
        let (s, e) = self.pattern_range(pat_idx);
        (e - s) as usize
    }

    #[inline]
    pub fn pattern_stop(&self, pat_start: u32, pos: usize) -> usize {
        self.pat_stops.get(pat_start + pos as u32) as usize
    }

    #[inline]
    pub fn pattern_stop_flags(&self, pat_start: u32, pos: usize) -> u8 {
        let Some(flags) = self.pat_stop_flags else {
            return 0;
        };
        let idx = pat_start + pos as u32;
        if idx < flags.len() {
            flags.get(idx)
        } else {
            0
        }
    }

    #[inline]
    pub fn offset_tenths(&self, off_idx: u32, pos: usize) -> i32 {
        let start = self.off_starts.get(off_idx);
        self.off_vals.get_i32(start + pos as u32)
    }

    #[inline]
    pub fn offset_range(&self, off_idx: u32) -> (u32, u32) {
        (
            self.off_starts.get(off_idx),
            self.off_starts.get(off_idx + 1),
        )
    }

    #[inline]
    pub fn day_trip(
        &self,
        day: DayKind,
        idx: u32,
    ) -> crate::schedule_shard_capnp::compact_trip::Reader<'a> {
        match day {
            DayKind::Weekday => self.weekday.get(idx),
            DayKind::Saturday => self.saturday.get(idx),
            DayKind::Sunday => self.sunday.get(idx),
        }
    }

    #[inline]
    pub fn day_len(&self, day: DayKind) -> u32 {
        match day {
            DayKind::Weekday => self.weekday.len(),
            DayKind::Saturday => self.saturday.len(),
            DayKind::Sunday => self.sunday.len(),
        }
    }

    #[inline]
    pub fn raw_root(&self) -> &feed_schedule_shard::Reader<'a> {
        &self.root
    }
}

pub struct ShardDerivedIndex {
    pub stop_idx_by_id: HashMap<String, usize>,
    pub patterns_by_stop: Vec<Vec<usize>>,
    pub pattern_stop_pos: Vec<HashMap<usize, usize>>,
    pub weekday_by_pat: Vec<Vec<u32>>,
    pub saturday_by_pat: Vec<Vec<u32>>,
    pub sunday_by_pat: Vec<Vec<u32>>,
    pub stop_volume: Vec<u32>,
    pub is_terminus: Vec<bool>,
    pub hub_transfer_penalty: Vec<u8>,
    pub max_stop_volume: u32,
}

impl ShardDerivedIndex {
    #[inline]
    pub fn trips_for_pat(&self, day: DayKind, pat_idx: usize) -> &[u32] {
        match day {
            DayKind::Weekday => &self.weekday_by_pat[pat_idx],
            DayKind::Saturday => &self.saturday_by_pat[pat_idx],
            DayKind::Sunday => &self.sunday_by_pat[pat_idx],
        }
    }
}

pub fn read_capnp_schema_version(bytes: &[u8]) -> Result<u16, String> {
    if !bytes.len().is_multiple_of(8) {
        return Err(format!(
            "Cap'n Proto shard length {} is not a multiple of 8 bytes",
            bytes.len()
        ));
    }
    let word_count = bytes.len() / 8;
    let mut words = capnp::Word::allocate_zeroed_vec(word_count);
    capnp::Word::words_to_bytes_mut(&mut words).copy_from_slice(bytes);
    let opts = ReaderOptions {
        traversal_limit_in_words: None,
        nesting_limit: 64,
    };
    let mut slice = capnp::Word::words_to_bytes(&words);
    let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
        .map_err(|e| format!("failed to parse Cap'n Proto message: {e}"))?;
    let root = reader
        .get_root::<feed_schedule_shard::Reader<'_>>()
        .map_err(|e| format!("failed to read root FeedScheduleShard: {e}"))?;
    Ok(root.get_schema_version())
}

pub struct LoadedShard {
    words: Vec<capnp::Word>,
    pub feed_id: String,
    pub name: String,
    pub default_mode: ModeCode,
    pub allow_transfers: bool,
    pub tz_offset_min: i16,
    pub is_multi_timezone: bool,
    pub default_service_class: DefaultServiceClass,
    pub transfer_class: TransferClass,
    pub min_guaranteed_conn_min: u16,
    pub stop_tz_offsets: Vec<i16>,
    pub dates: ServiceDates,
    pub calendar_end_date: Option<String>,
    pub derived: ShardDerivedIndex,
}

impl LoadedShard {
    #[inline]
    pub fn effective_tz_offset_min(&self) -> i16 {
        self.tz_offset_min
    }

    #[inline]
    pub fn effective_stop_tz_offset_min(&self, stop_idx: usize) -> i16 {
        self.stop_tz_offsets
            .get(stop_idx)
            .copied()
            .unwrap_or_else(|| self.effective_tz_offset_min())
    }

    #[inline]
    pub fn resolve_stops_tz_offset_min(&self, stop_indices: &[usize]) -> i16 {
        stop_indices
            .first()
            .map(|&idx| self.effective_stop_tz_offset_min(idx))
            .unwrap_or_else(|| self.effective_tz_offset_min())
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if !bytes.len().is_multiple_of(8) {
            return Err(format!(
                "Cap'n Proto shard length {} is not a multiple of 8 bytes",
                bytes.len()
            ));
        }
        let word_count = bytes.len() / 8;
        let mut words = capnp::Word::allocate_zeroed_vec(word_count);
        capnp::Word::words_to_bytes_mut(&mut words).copy_from_slice(bytes);

        let opts = ReaderOptions {
            traversal_limit_in_words: None,
            nesting_limit: 64,
        };
        let mut slice = capnp::Word::words_to_bytes(&words);
        let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
            .map_err(|e| format!("failed to parse Cap'n Proto message: {e}"))?;
        let root = reader
            .get_root::<feed_schedule_shard::Reader<'_>>()
            .map_err(|e| format!("failed to read root FeedScheduleShard: {e}"))?;

        let version = root.get_schema_version();
        if version != 1 && version != SHARD_SCHEMA_VERSION {
            return Err(format!("unsupported shard schemaVersion {version}"));
        }

        let feed_id = root
            .get_feed_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid feedId UTF-8: {e}"))?
            .to_string();
        let name = root
            .get_name()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid name UTF-8: {e}"))?
            .to_string();
        let default_mode = ModeCode::from_capnp(
            root.get_default_mode()
                .map_err(|e| format!("invalid defaultMode: {e}"))?,
        );
        let allow_transfers = root.get_allow_transfers();
        let tz_offset_min = root.get_tz_offset_min();
        let is_multi_timezone = root.get_is_multi_timezone();
        let default_service_class = root
            .get_default_service_class()
            .map(DefaultServiceClass::from_capnp)
            .unwrap_or(DefaultServiceClass::Auto);
        let transfer_class = root
            .get_transfer_class()
            .map(TransferClass::from_capnp)
            .unwrap_or_else(|_| {
                crate::transfer_policy::default_transfer_class(default_mode, default_service_class)
            });
        let min_guaranteed_conn_min = root.get_min_guaranteed_conn_min();
        let calendar_end_date = root
            .get_calendar_end_date()
            .ok()
            .and_then(|t| t.to_str().ok())
            .and_then(opt_non_empty);
        let feed_tz = tz_offset_min;

        let d = root
            .get_dates()
            .map_err(|e| format!("missing dates: {e}"))?;
        let dates = ServiceDates {
            weekday: d
                .get_weekday()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid dates.weekday: {e}"))?
                .to_string(),
            saturday: d
                .get_saturday()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid dates.saturday: {e}"))?
                .to_string(),
            sunday: d
                .get_sunday()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid dates.sunday: {e}"))?
                .to_string(),
        };

        let stops = root
            .get_stops()
            .map_err(|e| format!("invalid stops: {e}"))?;
        let routes = root
            .get_routes()
            .map_err(|e| format!("invalid routes: {e}"))?;
        let pat_starts = root
            .get_pattern_starts()
            .map_err(|e| format!("invalid patternStarts: {e}"))?;
        let pat_stops = root
            .get_pattern_stops()
            .map_err(|e| format!("invalid patternStops: {e}"))?;
        if root.has_pattern_stop_flags() {
            let pat_stop_flags = root
                .get_pattern_stop_flags()
                .map_err(|e| format!("invalid patternStopFlags: {e}"))?;
            if !pat_stop_flags.is_empty() && pat_stop_flags.len() != pat_stops.len() {
                return Err(format!(
                    "patternStopFlags len {} != patternStops len {}",
                    pat_stop_flags.len(),
                    pat_stops.len()
                ));
            }
        }
        let offsets = root
            .get_offsets()
            .map_err(|e| format!("invalid offsets: {e}"))?;
        let off_starts = offsets
            .get_starts()
            .map_err(|e| format!("invalid offsets.starts: {e}"))?;
        let off_vals = match offsets
            .get_values()
            .which()
            .map_err(|e| format!("invalid offsets.values union: {e}"))?
        {
            offset_table::values::I16Tenths(r) => {
                OffsetValuesRef::I16(r.map_err(|e| format!("invalid i16Tenths: {e}"))?)
            }
            offset_table::values::I32Tenths(r) => {
                OffsetValuesRef::I32(r.map_err(|e| format!("invalid i32Tenths: {e}"))?)
            }
        };

        let num_stops = stops.len() as usize;
        let mut stop_idx_by_id = HashMap::with_capacity(num_stops);
        let mut stop_tz_offsets = Vec::with_capacity(num_stops);
        for i in 0..stops.len() {
            let st = stops.get(i);
            let id = st
                .get_id()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid stop.id: {e}"))?;
            let _ = st
                .get_slug()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid stop.slug: {e}"))?;
            let _ = st
                .get_code()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid stop.code: {e}"))?;
            let _ = st
                .get_name()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid stop.name: {e}"))?;
            let tz = if st.get_has_tz_offset() {
                st.get_tz_offset_min()
            } else if is_multi_timezone {
                let lat = st.get_lat_e5() as f64 / 100_000.0;
                let lon = st.get_lon_e5() as f64 / 100_000.0;
                infer_na_tz_offset_from_coords(lat, lon).unwrap_or(feed_tz)
            } else {
                feed_tz
            };
            stop_tz_offsets.push(tz);
            stop_idx_by_id.insert(id.to_string(), i as usize);
        }

        let num_routes = routes.len() as usize;
        let mut route_service_key_id = Vec::with_capacity(num_routes);
        let mut service_key_map = HashMap::<String, usize>::new();
        for i in 0..routes.len() {
            let rt = routes.get(i);
            let r_id = rt
                .get_id()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid route.id: {e}"))?;
            let r_short = rt
                .get_short_name()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid route.shortName: {e}"))?;
            let r_long = rt
                .get_long_name()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid route.longName: {e}"))?;
            let _ = rt
                .get_mode()
                .map_err(|e| format!("invalid route.mode: {e}"))?;
            let _ = rt
                .get_tier_slug()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid route.tierSlug: {e}"))?;
            let _ = rt
                .get_tier_name()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid route.tierName: {e}"))?;
            let _ = rt
                .get_tier_tagline()
                .and_then(|t| Ok(t.to_str()?))
                .map_err(|e| format!("invalid route.tierTagline: {e}"))?;
            let r_skey = rt
                .get_service_key()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let r_dsn = rt
                .get_display_short_name()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let r_dln = rt
                .get_display_long_name()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let r_color = rt
                .get_color()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let r_text = rt
                .get_text_color()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let key = normalized_service_from_record(
                r_id,
                r_short,
                r_long,
                r_skey,
                r_dsn,
                r_dln,
                r_color,
                r_text,
                rt.get_sort_rank(),
            )
            .key;
            let next_id = service_key_map.len();
            let kid = *service_key_map.entry(key).or_insert(next_id);
            route_service_key_id.push(kid);
        }

        if pat_starts.is_empty() {
            return Err("patternStarts must have at least 1 entry".to_string());
        }
        let num_patterns = pat_starts.len() as usize - 1;
        let mut patterns_by_stop: Vec<Vec<usize>> = vec![Vec::new(); num_stops];
        let mut pattern_stop_pos: Vec<HashMap<usize, usize>> = Vec::with_capacity(num_patterns);

        let pat_stops_len = pat_stops.len();
        for p_idx in 0..num_patterns {
            let start = pat_starts.get(p_idx as u32);
            let end = pat_starts.get(p_idx as u32 + 1);
            if end < start || end > pat_stops_len {
                return Err(format!("invalid patternStarts range [{start}, {end})"));
            }
            let pat_len = (end - start) as usize;
            let mut pos_map = HashMap::with_capacity(pat_len);
            for pos in 0..pat_len {
                let s_idx = pat_stops.get(start + pos as u32) as usize;
                if s_idx >= num_stops {
                    return Err(format!(
                        "pattern stop index {s_idx} >= num_stops {num_stops}"
                    ));
                }
                if let std::collections::hash_map::Entry::Vacant(e) = pos_map.entry(s_idx) {
                    e.insert(pos);
                    patterns_by_stop[s_idx].push(p_idx);
                }
            }
            pattern_stop_pos.push(pos_map);
        }

        if off_starts.is_empty() {
            return Err("offsets.starts must have at least 1 entry".to_string());
        }
        let num_offsets = off_starts.len() as usize - 1;
        let off_vals_len = off_vals.len();
        for o_idx in 0..num_offsets {
            let s = off_starts.get(o_idx as u32);
            let e = off_starts.get(o_idx as u32 + 1);
            if e < s || e > off_vals_len {
                return Err(format!("invalid offsets range [{s}, {e})"));
            }
        }

        let validate_and_bucket = |trips: capnp::struct_list::Reader<
            '_,
            crate::schedule_shard_capnp::compact_trip::Owned,
        >|
         -> Result<Vec<Vec<u32>>, String> {
            let mut by_pat = vec![Vec::new(); num_patterns];
            for i in 0..trips.len() {
                let tr = trips.get(i);
                let r_idx = tr.get_route_idx() as usize;
                let p_idx = tr.get_pattern_idx() as usize;
                let dep_off = tr.get_dep_offset_idx();
                let arr_off = tr.get_arr_offset_idx();
                if r_idx >= num_routes {
                    return Err(format!("trip routeIdx {r_idx} >= {num_routes}"));
                }
                if p_idx >= num_patterns {
                    return Err(format!("trip patternIdx {p_idx} >= {num_patterns}"));
                }
                let pat_len =
                    (pat_starts.get(p_idx as u32 + 1) - pat_starts.get(p_idx as u32)) as u32;
                if dep_off as usize >= num_offsets {
                    return Err(format!("trip depOffsetIdx {dep_off} >= {num_offsets}"));
                }
                let dep_len = off_starts.get(dep_off + 1) - off_starts.get(dep_off);
                if dep_len != pat_len {
                    return Err(format!("dep offset len {dep_len} != pattern len {pat_len}"));
                }
                if arr_off != SAME_ARR_OFFSET_SENTINEL {
                    if arr_off as usize >= num_offsets {
                        return Err(format!("trip arrOffsetIdx {arr_off} >= {num_offsets}"));
                    }
                    let arr_len = off_starts.get(arr_off + 1) - off_starts.get(arr_off);
                    if arr_len != pat_len {
                        return Err(format!("arr offset len {arr_len} != pattern len {pat_len}"));
                    }
                }
                by_pat[p_idx].push(i);
            }
            Ok(by_pat)
        };

        let weekday_list = root
            .get_weekday()
            .map_err(|e| format!("invalid weekday list: {e}"))?;
        let saturday_list = root
            .get_saturday()
            .map_err(|e| format!("invalid saturday list: {e}"))?;
        let sunday_list = root
            .get_sunday()
            .map_err(|e| format!("invalid sunday list: {e}"))?;

        let weekday_by_pat = validate_and_bucket(weekday_list)?;
        let saturday_by_pat = validate_and_bucket(saturday_list)?;
        let sunday_by_pat = validate_and_bucket(sunday_list)?;

        let mut stop_volume = vec![0_u32; num_stops];
        let mut is_terminus = vec![false; num_stops];
        let mut stop_service_sets: Vec<HashSet<usize>> = vec![HashSet::new(); num_stops];
        for p_idx in 0..num_patterns {
            let start = pat_starts.get(p_idx as u32);
            let end = pat_starts.get(p_idx as u32 + 1);
            if end <= start {
                continue;
            }
            let wd_cnt = weekday_by_pat[p_idx].len() as u32;
            let sat_cnt = saturday_by_pat[p_idx].len() as u32;
            let sun_cnt = sunday_by_pat[p_idx].len() as u32;
            let pat_total = wd_cnt + sat_cnt + sun_cnt;
            if pat_total == 0 {
                continue;
            }
            if wd_cnt >= 4 {
                is_terminus[pat_stops.get(start) as usize] = true;
                is_terminus[pat_stops.get(end - 1) as usize] = true;
            }

            let mut pat_keys = HashSet::<usize>::new();
            for &t_i in &weekday_by_pat[p_idx] {
                let r_idx = weekday_list.get(t_i).get_route_idx() as usize;
                pat_keys.insert(route_service_key_id[r_idx]);
            }
            for &t_i in &saturday_by_pat[p_idx] {
                let r_idx = saturday_list.get(t_i).get_route_idx() as usize;
                pat_keys.insert(route_service_key_id[r_idx]);
            }
            for &t_i in &sunday_by_pat[p_idx] {
                let r_idx = sunday_list.get(t_i).get_route_idx() as usize;
                pat_keys.insert(route_service_key_id[r_idx]);
            }

            for &s_idx in pattern_stop_pos[p_idx].keys() {
                stop_volume[s_idx] += pat_total;
                stop_service_sets[s_idx].extend(&pat_keys);
            }
        }
        let hub_transfer_penalty: Vec<u8> = stop_service_sets
            .into_iter()
            .map(|set| hub_transfer_penalty_min(set.len()))
            .collect();
        let max_stop_volume = stop_volume.iter().copied().max().unwrap_or(1).max(1);

        let _ = (feed_id.len(), name.len());

        let derived = ShardDerivedIndex {
            stop_idx_by_id,
            patterns_by_stop,
            pattern_stop_pos,
            weekday_by_pat,
            saturday_by_pat,
            sunday_by_pat,
            stop_volume,
            is_terminus,
            hub_transfer_penalty,
            max_stop_volume,
        };

        Ok(Self {
            words,
            feed_id,
            name,
            default_mode,
            allow_transfers,
            tz_offset_min,
            is_multi_timezone,
            default_service_class,
            transfer_class,
            min_guaranteed_conn_min,
            stop_tz_offsets,
            dates,
            calendar_end_date,
            derived,
        })
    }

    pub fn from_json_shard(shard: &FeedScheduleShard) -> Result<Self, String> {
        let bytes = write_shard_capnp(shard)?;
        Self::from_bytes(&bytes)
    }

    pub fn byte_len(&self) -> usize {
        self.words.len() * 8
    }

    /// Estimates total heap + inline memory retained by this loaded shard and its derived indices.
    pub fn estimated_ram_bytes(&self) -> usize {
        use std::mem::size_of;

        let mut total = size_of::<Self>();
        total += self.words.capacity() * size_of::<capnp::Word>();
        total += self.feed_id.capacity()
            + self.name.capacity()
            + self.dates.weekday.capacity()
            + self.dates.saturday.capacity()
            + self.dates.sunday.capacity()
            + self.calendar_end_date.as_ref().map_or(0, String::capacity);
        total += self.stop_tz_offsets.capacity() * size_of::<i16>();

        let d = &self.derived;
        total += d.stop_idx_by_id.capacity() * (size_of::<String>() + size_of::<usize>() + 1);
        total += d.stop_idx_by_id.keys().map(String::capacity).sum::<usize>();
        total += d.patterns_by_stop.capacity() * size_of::<Vec<usize>>();
        total += d
            .patterns_by_stop
            .iter()
            .map(|v| v.capacity() * size_of::<usize>())
            .sum::<usize>();
        total += d.pattern_stop_pos.capacity() * size_of::<HashMap<usize, usize>>();
        total += d
            .pattern_stop_pos
            .iter()
            .map(|m| m.capacity() * (size_of::<usize>() * 2 + 1))
            .sum::<usize>();
        for by_pat in [&d.weekday_by_pat, &d.saturday_by_pat, &d.sunday_by_pat] {
            total += by_pat.capacity() * size_of::<Vec<u32>>();
            total += by_pat
                .iter()
                .map(|v| v.capacity() * size_of::<u32>())
                .sum::<usize>();
        }
        total += d.stop_volume.capacity() * size_of::<u32>();
        total += d.is_terminus.capacity() * size_of::<bool>();
        total += d.hub_transfer_penalty.capacity() * size_of::<u8>();

        total
    }

    pub fn with_view<F, R>(&self, f: F) -> R
    where
        F: FnOnce(&ShardView<'_>) -> R,
    {
        let opts = ReaderOptions {
            traversal_limit_in_words: None,
            nesting_limit: 64,
        };
        let mut slice = capnp::Word::words_to_bytes(&self.words);
        let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
            .expect("prevalidated Cap'n Proto message");
        let root = reader
            .get_root::<feed_schedule_shard::Reader<'_>>()
            .expect("prevalidated FeedScheduleShard root");
        let stops = root.get_stops().expect("prevalidated stops");
        let routes = root.get_routes().expect("prevalidated routes");
        let pat_starts = root
            .get_pattern_starts()
            .expect("prevalidated patternStarts");
        let pat_stops = root.get_pattern_stops().expect("prevalidated patternStops");
        let pat_stop_flags = if root.has_pattern_stop_flags() {
            root.get_pattern_stop_flags().ok().filter(|f| !f.is_empty())
        } else {
            None
        };
        let offsets = root.get_offsets().expect("prevalidated offsets");
        let off_starts = offsets.get_starts().expect("prevalidated offsets.starts");
        let off_vals = match offsets
            .get_values()
            .which()
            .expect("prevalidated offsets.values")
        {
            offset_table::values::I16Tenths(r) => OffsetValuesRef::I16(r.expect("i16")),
            offset_table::values::I32Tenths(r) => OffsetValuesRef::I32(r.expect("i32")),
        };
        let weekday = root.get_weekday().expect("prevalidated weekday");
        let saturday = root.get_saturday().expect("prevalidated saturday");
        let sunday = root.get_sunday().expect("prevalidated sunday");
        let view = ShardView {
            root,
            stops,
            routes,
            pat_starts,
            pat_stops,
            pat_stop_flags,
            off_starts,
            off_vals,
            weekday,
            saturday,
            sunday,
        };
        f(&view)
    }

    pub fn to_owned_shard(&self) -> Result<FeedScheduleShard, String> {
        Ok(self.with_view(|view| {
            let mut stops = Vec::with_capacity(view.num_stops());
            for i in 0..view.num_stops() {
                let s = view.stop(i);
                let code = s
                    .get_code()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .and_then(opt_non_empty);
                stops.push(FeedStopRecord {
                    id: s.get_id().unwrap().to_str().unwrap().to_string(),
                    code,
                    slug: s.get_slug().unwrap().to_str().unwrap().to_string(),
                    name: s.get_name().unwrap().to_str().unwrap().to_string(),
                    lat: s.get_lat_e5() as f64 / 100_000.0,
                    lon: s.get_lon_e5() as f64 / 100_000.0,
                    tz_offset_min: view.stop_tz_offset_min(i),
                });
            }

            let mut routes = Vec::with_capacity(view.num_routes());
            for i in 0..view.num_routes() {
                let r = view.route(i as u16);
                let skey = r
                    .get_service_key()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .and_then(opt_non_empty);
                let dsn = r
                    .get_display_short_name()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .and_then(opt_non_empty);
                let dln = r
                    .get_display_long_name()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .and_then(opt_non_empty);
                let color = r
                    .get_color()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .and_then(opt_non_empty);
                let tcolor = r
                    .get_text_color()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .and_then(opt_non_empty);
                let srank = r.get_sort_rank();
                let has_v2 = color.is_some() || skey.is_some() || dsn.is_some();
                routes.push(FeedRouteRecord {
                    id: r.get_id().unwrap().to_str().unwrap().to_string(),
                    short_name: r.get_short_name().unwrap().to_str().unwrap().to_string(),
                    long_name: r.get_long_name().unwrap().to_str().unwrap().to_string(),
                    mode: ModeCode::from_capnp(r.get_mode().unwrap()),
                    tier_slug: r
                        .get_tier_slug()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .and_then(opt_non_empty),
                    tier_name: r
                        .get_tier_name()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .and_then(opt_non_empty),
                    tier_tagline: r
                        .get_tier_tagline()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .and_then(opt_non_empty),
                    service_key: skey,
                    display_short_name: dsn,
                    display_long_name: dln,
                    color,
                    text_color: tcolor,
                    sort_rank: has_v2.then_some(srank),
                });
            }

            let mut patterns = Vec::with_capacity(view.num_patterns());
            let has_flags = view.pat_stop_flags.is_some();
            let mut pattern_flags_vec = if has_flags {
                Some(Vec::with_capacity(view.num_patterns()))
            } else {
                None
            };
            for p_idx in 0..view.num_patterns() {
                let (s, e) = view.pattern_range(p_idx);
                let mut pat = Vec::with_capacity((e - s) as usize);
                let mut fpat = if has_flags {
                    Vec::with_capacity((e - s) as usize)
                } else {
                    Vec::new()
                };
                for pos in 0..(e - s) as usize {
                    pat.push(view.pattern_stop(s, pos));
                    if has_flags {
                        fpat.push(view.pattern_stop_flags(s, pos));
                    }
                }
                patterns.push(pat);
                if let Some(ref mut pf) = pattern_flags_vec {
                    pf.push(fpat);
                }
            }

            let num_offsets = view.off_starts.len() as usize - 1;
            let mut offsets = Vec::with_capacity(num_offsets);
            for o_idx in 0..num_offsets {
                let (s, e) = view.offset_range(o_idx as u32);
                let mut vec = Vec::with_capacity((e - s) as usize);
                for pos in 0..(e - s) as usize {
                    vec.push(view.offset_tenths(o_idx as u32, pos) as f64 / 10.0);
                }
                offsets.push(vec);
            }

            let decode_day = |day: DayKind| -> Vec<CompactTripTuple> {
                let n = view.day_len(day);
                let mut out = Vec::with_capacity(n as usize);
                for i in 0..n {
                    let tr = view.day_trip(day, i);
                    let arr = tr.get_arr_offset_idx();
                    out.push(CompactTripTuple {
                        route_idx: tr.get_route_idx(),
                        pattern_idx: tr.get_pattern_idx(),
                        dep_off_idx: tr.get_dep_offset_idx(),
                        t0: tr.get_t0_tenths() as f64 / 10.0,
                        arr_off_idx: if arr == SAME_ARR_OFFSET_SENTINEL {
                            None
                        } else {
                            Some(arr)
                        },
                    });
                }
                out
            };

            FeedScheduleShard {
                feed_id: self.feed_id.clone(),
                name: self.name.clone(),
                default_mode: self.default_mode,
                allow_transfers: self.allow_transfers,
                tz_offset_min: self.tz_offset_min,
                is_multi_timezone: self.is_multi_timezone,
                default_service_class: self.default_service_class,
                transfer_class: self.transfer_class,
                min_guaranteed_conn_min: self.min_guaranteed_conn_min,
                dates: self.dates.clone(),
                calendar_end_date: self.calendar_end_date.clone(),
                stops,
                routes,
                patterns,
                pattern_flags: pattern_flags_vec,
                offsets,
                weekday: decode_day(DayKind::Weekday),
                saturday: decode_day(DayKind::Saturday),
                sunday: decode_day(DayKind::Sunday),
            }
        }))
    }
}

pub fn shard_stop_indices(shard: &LoadedShard, ids: &[String]) -> Vec<usize> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for id in ids {
        if let Some(&idx) = shard.derived.stop_idx_by_id.get(id) {
            if seen.insert(idx) {
                out.push(idx);
            }
        }
    }
    out
}

pub const TRANSFER_GRAPH_SCHEMA_VERSION: u16 = 1;

/// Converts standard GTFS/IANA timezone names into standard (non-DST) UTC offset minutes.
pub fn iana_to_standard_offset_min(tz: &str) -> Option<i16> {
    match tz.trim() {
        "America/Los_Angeles"
        | "America/Vancouver"
        | "US/Pacific"
        | "Canada/Pacific"
        | "PST"
        | "PST8PDT" => Some(-480),
        "America/Denver" | "America/Phoenix" | "America/Boise" | "America/Edmonton"
        | "US/Mountain" | "US/Arizona" | "Canada/Mountain" | "MST" | "MST7MDT" => Some(-420),
        "America/Chicago"
        | "America/Winnipeg"
        | "America/Regina"
        | "America/Menominee"
        | "America/Indiana/Tell_City"
        | "America/Indiana/Knox"
        | "America/North_Dakota/Center"
        | "US/Central"
        | "Canada/Central"
        | "CST"
        | "CST6CDT" => Some(-360),
        "America/New_York"
        | "America/Detroit"
        | "America/Toronto"
        | "America/Montreal"
        | "America/Indiana/Indianapolis"
        | "America/Kentucky/Louisville"
        | "US/Eastern"
        | "Canada/Eastern"
        | "EST"
        | "EST5EDT" => Some(-300),
        "America/Halifax" | "America/Moncton" | "Canada/Atlantic" => Some(-240),
        "America/Anchorage" | "America/Juneau" | "US/Alaska" => Some(-540),
        "Pacific/Honolulu" | "US/Hawaii" => Some(-600),
        "Asia/Tokyo" | "Japan" => Some(540),
        "Europe/London" | "UTC" | "Etc/UTC" | "GMT" => Some(0),
        _ => None,
    }
}

/// Infers standard UTC offset minutes for North American coordinates when per-stop
/// GTFS `stop_timezone` is unavailable (primarily multi-timezone `amtrak` shards).
pub fn infer_na_tz_offset_from_coords(lat: f64, lon: f64) -> Option<i16> {
    if !lat.is_finite()
        || !lon.is_finite()
        || !(20.0..=72.0).contains(&lat)
        || !(-170.0..=-50.0).contains(&lon)
    {
        return None;
    }
    if (lat >= 47.0 && lon <= -116.1) || (lat < 47.0 && lon <= -114.2) {
        Some(-480)
    } else if (lat < 32.0 && lon <= -104.8) || (lat >= 32.0 && lon <= -103.8) {
        Some(-420)
    } else if lon <= -87.3 || (lat < 37.5 && lon <= -86.6) {
        Some(-360)
    } else {
        Some(-300)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WalkTransferEdge {
    pub to_feed: String,
    pub to_stop_id: String,
    pub walk_min: u8,
    pub kind: crate::types::TransferKind,
    pub label: Option<String>,
    pub transfer_type: u8,
    pub guaranteed: bool,
}

pub struct LoadedTransferGraph {
    pub schema_version: u16,
    pub edge_count: usize,
    adjacency: HashMap<String, HashMap<String, Vec<WalkTransferEdge>>>,
    feed_adj: HashMap<String, HashSet<String>>,
}

impl LoadedTransferGraph {
    pub fn empty() -> Self {
        Self {
            schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
            edge_count: 0,
            adjacency: HashMap::new(),
            feed_adj: HashMap::new(),
        }
    }

    pub fn from_file(file: &crate::types::TransferGraphFile) -> Self {
        let mut adjacency: HashMap<String, HashMap<String, Vec<WalkTransferEdge>>> = HashMap::new();
        let mut feed_adj: HashMap<String, HashSet<String>> = HashMap::new();
        for e in &file.edges {
            adjacency
                .entry(e.from_feed.clone())
                .or_default()
                .entry(e.from_stop_id.clone())
                .or_default()
                .push(WalkTransferEdge {
                    to_feed: e.to_feed.clone(),
                    to_stop_id: e.to_stop_id.clone(),
                    walk_min: e.walk_min,
                    kind: e.kind,
                    label: e.label.clone(),
                    transfer_type: e.transfer_type,
                    guaranteed: e.guaranteed,
                });
            feed_adj
                .entry(e.from_feed.clone())
                .or_default()
                .insert(e.to_feed.clone());
            feed_adj
                .entry(e.to_feed.clone())
                .or_default()
                .insert(e.from_feed.clone());
        }
        Self {
            schema_version: file.schema_version,
            edge_count: file.edges.len(),
            adjacency,
            feed_adj,
        }
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let parsed = read_transfer_graph_capnp(bytes)?;
        Ok(Self::from_file(&parsed))
    }

    #[inline]
    pub fn edges_from(&self, feed_id: &str, stop_id: &str) -> &[WalkTransferEdge] {
        static EMPTY: &[WalkTransferEdge] = &[];
        self.adjacency
            .get(feed_id)
            .and_then(|m| m.get(stop_id))
            .map(Vec::as_slice)
            .unwrap_or(EMPTY)
    }

    #[inline]
    pub fn connected_feeds(&self, feed_id: &str) -> Option<&HashSet<String>> {
        self.feed_adj.get(feed_id)
    }

    #[inline]
    pub fn feed_adjacency(&self) -> &HashMap<String, HashSet<String>> {
        &self.feed_adj
    }
}

pub fn write_transfer_graph_capnp(
    graph: &crate::types::TransferGraphFile,
) -> Result<Vec<u8>, String> {
    let mut feed_set = std::collections::BTreeSet::<&str>::new();
    for e in &graph.edges {
        feed_set.insert(e.from_feed.as_str());
        feed_set.insert(e.to_feed.as_str());
    }
    let feeds: Vec<&str> = feed_set.into_iter().collect();
    let feed_to_idx: HashMap<&str, u16> = feeds
        .iter()
        .enumerate()
        .map(|(i, &f)| (f, i as u16))
        .collect();

    let mut message = capnp::message::Builder::new_default();
    {
        let mut root =
            message.init_root::<crate::schedule_shard_capnp::transfer_graph::Builder<'_>>();
        root.set_schema_version(graph.schema_version);
        {
            let mut feeds_b = root.reborrow().init_feeds(
                u32::try_from(feeds.len()).map_err(|_| "too many feeds in TransferGraph")?,
            );
            for (i, &fid) in feeds.iter().enumerate() {
                feeds_b.set(i as u32, fid);
            }
        }
        {
            let mut edges_b = root.reborrow().init_edges(
                u32::try_from(graph.edges.len()).map_err(|_| "too many edges in TransferGraph")?,
            );
            for (i, e) in graph.edges.iter().enumerate() {
                let mut eb = edges_b.reborrow().get(i as u32);
                eb.set_from_feed_idx(feed_to_idx[e.from_feed.as_str()]);
                eb.set_from_stop_id(&e.from_stop_id);
                eb.set_to_feed_idx(feed_to_idx[e.to_feed.as_str()]);
                eb.set_to_stop_id(&e.to_stop_id);
                eb.set_walk_min(e.walk_min);
                eb.set_kind(e.kind.to_capnp());
                eb.set_label(e.label.as_deref().unwrap_or(""));
                eb.set_transfer_type(e.transfer_type);
                eb.set_guaranteed(e.guaranteed);
            }
        }
    }
    Ok(serialize::write_message_to_words(&message))
}

pub fn read_transfer_graph_capnp(bytes: &[u8]) -> Result<crate::types::TransferGraphFile, String> {
    if !bytes.len().is_multiple_of(8) {
        return Err(format!(
            "Cap'n Proto transfer graph length {} is not a multiple of 8 bytes",
            bytes.len()
        ));
    }
    let word_count = bytes.len() / 8;
    let mut words = capnp::Word::allocate_zeroed_vec(word_count);
    capnp::Word::words_to_bytes_mut(&mut words).copy_from_slice(bytes);

    let opts = ReaderOptions {
        traversal_limit_in_words: None,
        nesting_limit: 64,
    };
    let mut slice = capnp::Word::words_to_bytes(&words);
    let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
        .map_err(|e| format!("failed to parse Cap'n Proto transfer graph: {e}"))?;
    let root = reader
        .get_root::<crate::schedule_shard_capnp::transfer_graph::Reader<'_>>()
        .map_err(|e| format!("failed to read root TransferGraph: {e}"))?;
    let schema_version = root.get_schema_version();
    if schema_version != TRANSFER_GRAPH_SCHEMA_VERSION {
        return Err(format!(
            "unsupported transfer graph schemaVersion {schema_version}"
        ));
    }
    let feeds_r = root
        .get_feeds()
        .map_err(|e| format!("invalid transfer feeds list: {e}"))?;
    let mut feeds = Vec::with_capacity(feeds_r.len() as usize);
    for i in 0..feeds_r.len() {
        let fid = feeds_r
            .get(i)
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid transfer feed UTF-8: {e}"))?
            .to_string();
        feeds.push(fid);
    }

    let list = root
        .get_edges()
        .map_err(|e| format!("invalid transfer edges list: {e}"))?;
    let mut edges = Vec::with_capacity(list.len() as usize);
    for i in 0..list.len() {
        let er = list.get(i);
        let from_idx = er.get_from_feed_idx() as usize;
        let to_idx = er.get_to_feed_idx() as usize;
        let from_feed = feeds
            .get(from_idx)
            .ok_or_else(|| format!("transfer fromFeedIdx {from_idx} out of range"))?
            .clone();
        let to_feed = feeds
            .get(to_idx)
            .ok_or_else(|| format!("transfer toFeedIdx {to_idx} out of range"))?
            .clone();
        let from_stop_id = er
            .get_from_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid transfer fromStopId UTF-8: {e}"))?
            .to_string();
        let to_stop_id = er
            .get_to_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid transfer toStopId UTF-8: {e}"))?
            .to_string();
        let kind = crate::types::TransferKind::from_capnp(
            er.get_kind()
                .map_err(|e| format!("invalid transfer kind: {e}"))?,
        );
        let label = er
            .get_label()
            .ok()
            .and_then(|t| t.to_str().ok())
            .and_then(opt_non_empty);
        edges.push(crate::types::TransferEdgeRecord {
            from_feed,
            from_stop_id,
            to_feed,
            to_stop_id,
            walk_min: er.get_walk_min(),
            kind,
            label,
            transfer_type: er.get_transfer_type(),
            guaranteed: er.get_guaranteed(),
        });
    }
    Ok(crate::types::TransferGraphFile {
        schema_version,
        edges,
    })
}
