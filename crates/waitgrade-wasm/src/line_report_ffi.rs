//! FFI helper for lazy single-line report evaluation.

use waitgrade_core::line_eval::{evaluate_line_report_from_shard, LineReportInput};

use crate::wire_types::LineReportRequest;
use crate::{set_error, write_optional_json_result, CACHE_UNAVAILABLE, SHARD_CACHE};

pub(crate) fn evaluate_line_report_bytes(bytes: &[u8]) -> i32 {
    let req: LineReportRequest = match serde_json::from_slice(bytes) {
        Ok(v) => v,
        Err(e) => return set_error(&format!("invalid evaluate_line_report request JSON: {e}")),
    };

    let feed_id = req.feed_id.trim().to_ascii_lowercase();
    SHARD_CACHE.with(|cache_cell| {
        let Ok(mut cache) = cache_cell.try_borrow_mut() else {
            return set_error(CACHE_UNAVAILABLE);
        };
        // Promote LRU recency (`contains` calls `LruCache::get`; `get_ref` only peeks).
        if !cache.contains(&feed_id) {
            return set_error("missing shard in WASM cache");
        }
        let Some(shard) = cache.get_ref(&feed_id) else {
            return set_error("missing shard in WASM cache");
        };

        let snap = evaluate_line_report_from_shard(
            shard,
            LineReportInput {
                entity_id: &req.entity_id,
                agency_entity_id: &req.agency_entity_id,
                line_slug: &req.line_slug,
                agency_name: &req.agency_name,
                region: &req.region,
                feed_kind: &req.feed_kind,
            },
        );
        write_optional_json_result(snap, "LineReportSnapshot")
    })
}

#[cfg(test)]
mod tests {
    use waitgrade_core::line_eval::LineReportSnapshot;
    use waitgrade_core::shard_io::write_shard_capnp;

    use crate::schema_gate_tests::{make_synthetic_shard, read_result_string};
    use crate::{clear_shards, evaluate_line_report, load_shard};

    #[test]
    fn evaluate_line_report_handles_hit_miss_missing_shard_and_invalid_json() {
        clear_shards();

        // Missing shard returns -1 with canonical error message
        let req = serde_json::json!({
            "feedId": "synth-line",
            "lineSlug": "r1",
            "entityId": "ln1234567890abcdefghij1234",
            "agencyEntityId": "ag1234567890abcdefghij1234",
            "agencyName": "Synth Transit",
            "region": "bay-area",
            "feedKind": "gtfs-static-regular",
        });
        let req_bytes = serde_json::to_vec(&req).expect("serialize req");
        let rc_missing = unsafe { evaluate_line_report(req_bytes.as_ptr(), req_bytes.len()) };
        assert_eq!(rc_missing, -1);
        assert_eq!(read_result_string(), "missing shard in WASM cache");

        // Invalid JSON returns -1
        let bad_json = b"{not json";
        let rc_bad = unsafe { evaluate_line_report(bad_json.as_ptr(), bad_json.len()) };
        assert_eq!(rc_bad, -1);
        assert!(read_result_string().contains("invalid evaluate_line_report request JSON"));

        // Load synthetic shard
        let shard = make_synthetic_shard("synth-line", 0);
        let raw = write_shard_capnp(&shard.to_owned_shard().expect("owned")).expect("encode");
        let fid = b"synth-line";
        assert_eq!(
            unsafe { load_shard(fid.as_ptr(), fid.len(), raw.as_ptr(), raw.len()) },
            0
        );

        // Hit returns 1 and valid LineReportSnapshot JSON
        let rc_hit = unsafe { evaluate_line_report(req_bytes.as_ptr(), req_bytes.len()) };
        assert_eq!(rc_hit, 1);
        let snap: LineReportSnapshot =
            serde_json::from_str(&read_result_string()).expect("parse LineReportSnapshot");
        assert_eq!(snap.feed_id, "synth-line");
        assert_eq!(snap.line_slug, "r1");
        assert_eq!(snap.entity_id, "ln1234567890abcdefghij1234");
        assert_eq!(snap.agency_entity_id, "ag1234567890abcdefghij1234");
        assert_eq!(snap.agency_name, "Synth Transit");
        assert_eq!(snap.region, "bay-area");
        assert_eq!(snap.feed_kind, "gtfs-static-regular");
        assert!(!snap.stops.is_empty());

        // Miss on unknown lineSlug returns 0 with empty buffer
        let miss_req = serde_json::json!({
            "feedId": "synth-line",
            "lineSlug": "does-not-exist",
            "entityId": "ln1234567890abcdefghij1234",
            "agencyEntityId": "ag1234567890abcdefghij1234",
            "agencyName": "Synth Transit",
            "region": "bay-area",
            "feedKind": "gtfs-static-regular",
        });
        let miss_bytes = serde_json::to_vec(&miss_req).expect("serialize miss req");
        let rc_miss = unsafe { evaluate_line_report(miss_bytes.as_ptr(), miss_bytes.len()) };
        assert_eq!(rc_miss, 0);
        assert!(read_result_string().is_empty());

        clear_shards();
    }
}
