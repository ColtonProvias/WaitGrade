//! Indexed CSV table reader for GTFS `.txt` files with pre-resolved column indices.

use std::collections::HashMap;
use std::io::{self, Cursor, Read};

use indexmap::IndexMap;

use crate::gtfs::{CalendarDateEx, CalendarRow};

pub(crate) fn read_csv_reader_with_headers<R, Init, State, Row>(
    mut reader: R,
    init_headers: Init,
    mut on_row: Row,
) -> Result<(), String>
where
    R: Read,
    Init: FnOnce(&HashMap<String, usize>) -> State,
    Row: FnMut(&csv::StringRecord, &State),
{
    let mut bom = [0u8; 3];
    let mut n = 0;
    while n < 3 {
        match reader.read(&mut bom[n..]) {
            Ok(0) => break,
            Ok(got) => n += got,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(format!("CSV read error: {e}")),
        }
    }
    if n == 0 {
        return Ok(());
    }
    let head = if n == 3 && bom == [0xEF, 0xBB, 0xBF] {
        &[][..]
    } else {
        &bom[..n]
    };
    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(true)
        .flexible(true)
        .trim(csv::Trim::All)
        .buffer_capacity(64 * 1024)
        .from_reader(Cursor::new(head).chain(reader));

    let headers = match rdr.headers() {
        Ok(h) => h.clone(),
        Err(e) if e.is_io_error() => return Err(format!("CSV read error: {e}")),
        Err(_) => return Ok(()),
    };
    let mut col_idx = HashMap::with_capacity(headers.len());
    for (idx, h) in headers.iter().enumerate() {
        col_idx.insert(h.trim().trim_start_matches('\u{feff}').to_string(), idx);
    }
    let state = init_headers(&col_idx);

    let mut rec = csv::StringRecord::new();
    while rdr
        .read_record(&mut rec)
        .map_err(|e| format!("CSV read error: {e}"))?
    {
        if rec.is_empty() || (rec.len() == 1 && rec.get(0).is_some_and(str::is_empty)) {
            continue;
        }
        on_row(&rec, &state);
    }
    Ok(())
}

pub(crate) fn read_csv_reader_cols<R: Read, const N: usize, Row>(
    reader: R,
    names: [&str; N],
    on_row: Row,
) -> Result<(), String>
where
    Row: FnMut(&csv::StringRecord, &[Option<usize>; N]),
{
    read_csv_reader_with_headers(
        reader,
        |col_idx| names.map(|n| col_idx.get(n).copied()),
        on_row,
    )
}

pub(crate) fn read_csv_table_cols<const N: usize, Row>(
    bytes: Option<&[u8]>,
    names: [&str; N],
    on_row: Row,
) -> Result<(), String>
where
    Row: FnMut(&csv::StringRecord, &[Option<usize>; N]),
{
    match bytes {
        Some(raw) if !raw.is_empty() => read_csv_reader_cols(Cursor::new(raw), names, on_row),
        _ => Ok(()),
    }
}

#[inline]
pub(crate) fn col_at(rec: &csv::StringRecord, idx: Option<usize>) -> &str {
    idx.and_then(|i| rec.get(i)).unwrap_or("")
}

pub fn parse_gtfs_time(ts: &str) -> Option<f64> {
    let s = ts.trim();
    if s.is_empty() {
        return None;
    }
    let mut parts = s.split(':');
    let h_str = parts.next()?;
    let m_str = parts.next()?;
    let sec_str = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let h: i64 = h_str.trim().parse().ok()?;
    let m: i64 = m_str.trim().parse().ok()?;
    let sec: f64 = sec_str.trim().parse().ok()?;
    if !sec.is_finite() {
        return None;
    }
    Some(h as f64 * 60.0 + m as f64 + sec / 60.0)
}

pub(crate) fn parse_calendar_csv(bytes: Option<&[u8]>) -> Result<Vec<CalendarRow>, String> {
    let mut calendar = Vec::new();
    read_csv_table_cols(
        bytes,
        [
            "service_id",
            "start_date",
            "end_date",
            "sunday",
            "monday",
            "tuesday",
            "wednesday",
            "thursday",
            "friday",
            "saturday",
        ],
        |rec, &[i_sid, i_start, i_end, i_sun, i_mon, i_tue, i_wed, i_thu, i_fri, i_sat]| {
            let service_id = col_at(rec, i_sid).to_string();
            if service_id.is_empty() {
                return;
            }
            calendar.push(CalendarRow {
                service_id,
                start_date: col_at(rec, i_start).to_string(),
                end_date: col_at(rec, i_end).to_string(),
                days: [
                    col_at(rec, i_sun) == "1",
                    col_at(rec, i_mon) == "1",
                    col_at(rec, i_tue) == "1",
                    col_at(rec, i_wed) == "1",
                    col_at(rec, i_thu) == "1",
                    col_at(rec, i_fri) == "1",
                    col_at(rec, i_sat) == "1",
                ],
            });
        },
    )?;
    Ok(calendar)
}

pub(crate) fn parse_calendar_dates_csv(
    bytes: Option<&[u8]>,
) -> Result<IndexMap<String, Vec<CalendarDateEx>>, String> {
    let mut calendar_dates: IndexMap<String, Vec<CalendarDateEx>> = IndexMap::new();
    read_csv_table_cols(
        bytes,
        ["date", "service_id", "exception_type"],
        |rec, &[i_date, i_sid, i_ex]| {
            let ds = col_at(rec, i_date).to_string();
            let service_id = col_at(rec, i_sid).to_string();
            let exception_type = col_at(rec, i_ex).to_string();
            if ds.is_empty() || service_id.is_empty() {
                return;
            }
            calendar_dates.entry(ds).or_default().push(CalendarDateEx {
                service_id,
                exception_type,
            });
        },
    )?;
    Ok(calendar_dates)
}
