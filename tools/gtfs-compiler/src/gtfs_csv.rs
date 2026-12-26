//! Indexed CSV table reader for GTFS `.txt` files with pre-resolved column indices.

use std::collections::HashMap;
use std::io::Cursor;

fn strip_bom(bytes: &[u8]) -> &[u8] {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    }
}

pub(crate) fn read_csv_table_cols<const N: usize, Row>(
    bytes: Option<&Vec<u8>>,
    names: [&str; N],
    mut on_row: Row,
) -> Result<(), String>
where
    Row: FnMut(&csv::StringRecord, &[Option<usize>; N]),
{
    let Some(raw) = bytes else {
        return Ok(());
    };
    let clean = strip_bom(raw);
    if clean.is_empty() {
        return Ok(());
    }
    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(true)
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(Cursor::new(clean));

    let headers = match rdr.headers() {
        Ok(h) => h.clone(),
        Err(_) => return Ok(()),
    };
    let mut col_idx = HashMap::with_capacity(headers.len());
    for (idx, h) in headers.iter().enumerate() {
        col_idx.insert(h.trim().trim_start_matches('\u{feff}').to_string(), idx);
    }
    let resolved = names.map(|n| col_idx.get(n).copied());

    let mut rec = csv::StringRecord::new();
    while rdr
        .read_record(&mut rec)
        .map_err(|e| format!("CSV read error: {e}"))?
    {
        if rec.is_empty() || (rec.len() == 1 && rec.get(0).is_some_and(str::is_empty)) {
            continue;
        }
        on_row(&rec, &resolved);
    }
    Ok(())
}

#[inline]
pub(crate) fn col_at<'a>(rec: &'a csv::StringRecord, idx: Option<usize>) -> &'a str {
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
