use capnp::serialize;
use waitgrade_core::capnp_limits::{
    parse_reader_options, validate_message_byte_len, view_reader_options, MAX_CAPNP_MESSAGE_BYTES,
};
use waitgrade_core::entity_id::{decode_entity_id, encode_entity_id, parse_uuid_hyphenated};
use waitgrade_core::registry_capnp::entity_registry;
use waitgrade_core::registry_io::{
    read_registry_capnp_with_version, EntityKind, RegistryEntryRecord, REGISTRY_SCHEMA_VERSION,
};
use waitgrade_core::schedule_shard_capnp::{feed_schedule_shard, transfer_graph};
use waitgrade_core::shard_io::{LoadedShard, ShardLoadError, SHARD_SCHEMA_VERSION};
use waitgrade_core::transfer_graph_io::{
    read_transfer_graph_capnp, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION,
};

const FAKE_LIST_LEN: u32 = 100_000_000;

fn read_u64_le(buf: &[u8], word_idx: usize) -> Result<u64, String> {
    let start = word_idx * 8;
    let bytes: [u8; 8] = buf
        .get(start..start + 8)
        .ok_or_else(|| format!("word index {word_idx} out of bounds"))?
        .try_into()
        .map_err(|_| "slice conversion failed".to_string())?;
    Ok(u64::from_le_bytes(bytes))
}

fn write_u64_le(buf: &mut [u8], word_idx: usize, val: u64) -> Result<(), String> {
    let start = word_idx * 8;
    let dst = buf
        .get_mut(start..start + 8)
        .ok_or_else(|| format!("word index {word_idx} out of bounds"))?;
    dst.copy_from_slice(&val.to_le_bytes());
    Ok(())
}

/// Encodes a Cap'n Proto composite list pointer with `total_body_words = 0`.
fn composite_list_ptr(offset_words: i32, total_body_words: u32) -> u64 {
    let off = (offset_words as u32) as u64 & 0x3fff_ffff;
    1 | (off << 2) | (7u64 << 32) | ((total_body_words as u64) << 35)
}

/// Encodes a Cap'n Proto struct tag word for a zero-width inline composite list.
fn zero_width_struct_tag(elem_count: u32) -> u64 {
    (elem_count as u64) << 2
}

/// Encodes a Cap'n Proto list pointer of bytes (`elem_size = 2`) for a Text blob.
fn text_list_ptr(offset_words: i32, byte_len_including_nul: u32) -> u64 {
    let off = (offset_words as u32) as u64 & 0x3fff_ffff;
    1 | (off << 2) | (2u64 << 32) | ((byte_len_including_nul as u64) << 35)
}

/// Replaces a pointer word inside a framed single-segment message (with 1-word
/// segment header) with a zero-width `InlineComposite(0 data, 0 ptr)` list.
fn patch_zero_width_list_framed(
    mut bytes: Vec<u8>,
    seg_ptr_word_idx: usize,
) -> Result<Vec<u8>, String> {
    let seg_word_count = (bytes.len() / 8) - 1;
    let file_ptr_word_idx = 1 + seg_ptr_word_idx;
    let tag_file_word_idx = bytes.len() / 8;
    let offset_words = i32::try_from(tag_file_word_idx)
        .map_err(|_| "tag index overflow".to_string())?
        - i32::try_from(file_ptr_word_idx + 1).map_err(|_| "ptr index overflow".to_string())?;
    write_u64_le(
        &mut bytes,
        file_ptr_word_idx,
        composite_list_ptr(offset_words, 0),
    )?;
    bytes.extend_from_slice(&zero_width_struct_tag(FAKE_LIST_LEN).to_le_bytes());
    // Update segment 0 word count in the framing header.
    let new_seg_words = (seg_word_count + 1) as u64;
    write_u64_le(&mut bytes, 0, new_seg_words << 32)?;
    Ok(bytes)
}

fn minimal_shard_words() -> Result<Vec<u8>, String> {
    let mut message = capnp::message::Builder::new_default();
    {
        let mut root = message.init_root::<feed_schedule_shard::Builder<'_>>();
        root.set_schema_version(SHARD_SCHEMA_VERSION);
        root.set_feed_id("f");
        root.set_name("n");
        let mut dates = root.reborrow().init_dates();
        dates.set_weekday("2026-01-05");
        dates.set_saturday("2026-01-10");
        dates.set_sunday("2026-01-11");
        let mut ps = root.reborrow().init_pattern_starts(1);
        ps.set(0, 0);
        let mut off = root.reborrow().init_offsets();
        let mut os = off.reborrow().init_starts(1);
        os.set(0, 0);
        let _ = off.init_values().init_i16_tenths(0);
    }
    Ok(serialize::write_message_to_words(&message))
}

fn root_ptr_base_word(words: &[u8], seg_offset: usize) -> Result<usize, String> {
    let root_ptr = read_u64_le(words, seg_offset)?;
    let offset = ((root_ptr >> 2) & 0x3fff_ffff) as usize;
    let data_words = ((root_ptr >> 32) & 0xffff) as usize;
    Ok(seg_offset + 1 + offset + data_words)
}

fn minimal_transfer_graph_words() -> Result<Vec<u8>, String> {
    let mut message = capnp::message::Builder::new_default();
    {
        let mut root = message.init_root::<transfer_graph::Builder<'_>>();
        root.set_schema_version(TRANSFER_GRAPH_SCHEMA_VERSION);
        let _ = root.reborrow().init_feeds(0);
        let _ = root.reborrow().init_edges(0);
    }
    Ok(serialize::write_message_to_words(&message))
}

fn minimal_registry_framed(with_entry: bool) -> Result<Vec<u8>, String> {
    let mut message = capnp::message::Builder::new_default();
    {
        let mut root = message.init_root::<entity_registry::Builder<'_>>();
        root.set_schema_version(REGISTRY_SCHEMA_VERSION);
        if with_entry {
            let uuid = parse_uuid_hyphenated("550e8400-e29b-41d4-a716-446655440000")?;
            let id = encode_entity_id(uuid);
            let raw_id = decode_entity_id(&id)?;
            let mut list = root.init_entries(1);
            let mut eb = list.reborrow().get(0);
            eb.set_id(&raw_id);
            eb.set_kind(waitgrade_core::registry_capnp::EntityKind::Station);
            eb.set_name("Station");
            eb.set_region("");
            let _ = eb.init_aliases(0);
        } else {
            let _ = root.init_entries(0);
        }
    }
    let mut out = Vec::new();
    serialize::write_message(&mut out, &message)
        .map_err(|e| format!("failed to serialize registry: {e}"))?;
    Ok(out)
}

/// Builds a pointer-aliasing bomb inside a single-segment message by making
/// `alias_count` Text pointers all point to the same ~4 KiB Text blob.
fn build_aliased_text_bomb_bytes(
    mut words: Vec<u8>,
    list_ptr_word_idx: usize,
    struct_data_words: u16,
    struct_ptr_words: u16,
    text_ptr_slot: usize,
    alias_count: usize,
    blob_bytes: usize,
) -> Result<Vec<u8>, String> {
    let seg_header_words = 1;
    let body_start_file_word = words.len() / 8;
    let elem_words = (struct_data_words as usize) + (struct_ptr_words as usize);
    let list_total_words = alias_count * elem_words;
    let blob_words = blob_bytes.div_ceil(8);
    let blob_file_word = body_start_file_word + 1 + list_total_words;

    // Point the target list pointer to the composite list tag word we append next.
    let file_list_ptr_idx = seg_header_words + list_ptr_word_idx;
    let offset_to_tag = i32::try_from(body_start_file_word)
        .map_err(|_| "tag overflow".to_string())?
        - i32::try_from(file_list_ptr_idx + 1).map_err(|_| "ptr overflow".to_string())?;
    write_u64_le(
        &mut words,
        file_list_ptr_idx,
        composite_list_ptr(offset_to_tag, list_total_words as u32),
    )?;

    let tag = (alias_count as u64) << 2
        | ((struct_data_words as u64) << 32)
        | ((struct_ptr_words as u64) << 48);
    words.extend_from_slice(&tag.to_le_bytes());

    let mut body = vec![0u8; list_total_words * 8];
    for idx in 0..alias_count {
        let ptr_word_in_body = idx * elem_words + (struct_data_words as usize) + text_ptr_slot;
        let file_ptr_word = body_start_file_word + 1 + ptr_word_in_body;
        let rel_offset = i32::try_from(blob_file_word)
            .map_err(|_| "blob offset overflow".to_string())?
            - i32::try_from(file_ptr_word + 1).map_err(|_| "ptr offset overflow".to_string())?;
        write_u64_le(
            &mut body,
            ptr_word_in_body,
            text_list_ptr(rel_offset, blob_bytes as u32),
        )?;
    }
    words.extend_from_slice(&body);

    let mut blob = vec![b'a'; blob_words * 8];
    if let Some(last) = blob.get_mut(blob_bytes.saturating_sub(1)) {
        *last = 0;
    }
    words.extend_from_slice(&blob);

    let new_seg_words = ((words.len() / 8) - 1) as u64;
    write_u64_le(&mut words, 0, new_seg_words << 32)?;
    Ok(words)
}

#[test]
fn rejects_zero_width_inline_composite_lists_in_shard() {
    let base = minimal_shard_words().unwrap();
    let ptr_base = root_ptr_base_word(&base, 1).unwrap() - 1;
    // FeedScheduleShard pointer slots: stops @3, routes @4, weekday @8, transfers slot 13 (field @21)
    for (name, slot) in [
        ("stops", 3),
        ("routes", 4),
        ("weekday", 8),
        ("transfers", 13),
    ] {
        let crafted = patch_zero_width_list_framed(base.clone(), ptr_base + slot).unwrap();
        assert!(
            LoadedShard::from_bytes(&crafted).is_err(),
            "shard with zero-width {name} list must be rejected"
        );
    }
}

#[test]
fn rejects_zero_width_inline_composite_lists_in_transfer_graph() {
    let base = minimal_transfer_graph_words().unwrap();
    let ptr_base = root_ptr_base_word(&base, 1).unwrap() - 1;
    // TransferGraph pointer slot: edges @1
    let crafted = patch_zero_width_list_framed(base, ptr_base + 1).unwrap();
    assert!(LoadedTransferGraph::from_bytes(&crafted).is_err());
    assert!(read_transfer_graph_capnp(&crafted).is_err());
}

#[test]
fn rejects_zero_width_inline_composite_lists_in_registry() {
    // EntityRegistry entries @0
    let empty_base = minimal_registry_framed(false).unwrap();
    let root_ptr_base = root_ptr_base_word(&empty_base, 1).unwrap();
    let crafted_entries = patch_zero_width_list_framed(empty_base, root_ptr_base - 1).unwrap();
    assert!(read_registry_capnp_with_version(&crafted_entries).is_err());

    // Valid entry with aliases @3
    let entry_base = minimal_registry_framed(true).unwrap();
    let reg_ptr_base = root_ptr_base_word(&entry_base, 1).unwrap();
    let entries_ptr = read_u64_le(&entry_base, reg_ptr_base).unwrap();
    let list_off = ((entries_ptr >> 2) & 0x3fff_ffff) as usize;
    let tag_file_idx = reg_ptr_base + 1 + list_off;
    let tag = read_u64_le(&entry_base, tag_file_idx).unwrap();
    let entry_data_words = ((tag >> 32) & 0xffff) as usize;
    let entry_aliases_seg_idx = (tag_file_idx + 1 + entry_data_words + 3) - 1;
    let crafted_aliases = patch_zero_width_list_framed(entry_base, entry_aliases_seg_idx).unwrap();
    assert!(read_registry_capnp_with_version(&crafted_aliases).is_err());
}

#[test]
fn rejects_pointer_aliasing_amplification_bombs() {
    // Shard: 64 stops each aliasing the same 4096-byte stop id text (~256 KiB traversed on ~3 KiB input).
    let shard_base = minimal_shard_words().unwrap();
    let shard_ptr_base = root_ptr_base_word(&shard_base, 1).unwrap() - 1;
    let shard_bomb = build_aliased_text_bomb_bytes(
        shard_base,
        shard_ptr_base + 3, // stops
        2,
        4,
        0, // StopRecord.id
        64,
        4096,
    )
    .unwrap();
    assert!(
        LoadedShard::from_bytes(&shard_bomb).is_err(),
        "shard pointer-aliasing bomb must be rejected"
    );

    // TransferGraph: 64 edges each aliasing the same 4096-byte fromStopId text.
    let tg_base = minimal_transfer_graph_words().unwrap();
    let tg_ptr_base = root_ptr_base_word(&tg_base, 1).unwrap() - 1;
    let tg_bomb = build_aliased_text_bomb_bytes(
        tg_base,
        tg_ptr_base + 1, // edges
        1,
        3,
        0, // TransferEdge.fromStopId
        64,
        4096,
    )
    .unwrap();
    assert!(
        read_transfer_graph_capnp(&tg_bomb).is_err(),
        "transfer graph pointer-aliasing bomb must be rejected"
    );

    // EntityRegistry: 64 entries each aliasing the same 4096-byte name text.
    let reg_base = minimal_registry_framed(false).unwrap();
    let reg_ptr_base = root_ptr_base_word(&reg_base, 1).unwrap() - 1;
    let reg_bomb = build_aliased_text_bomb_bytes(
        reg_base,
        reg_ptr_base, // entries
        3,
        4,
        1, // RegistryEntry.name
        64,
        4096,
    )
    .unwrap();
    assert!(
        read_registry_capnp_with_version(&reg_bomb).is_err(),
        "registry pointer-aliasing bomb must be rejected"
    );
}

#[test]
fn validates_message_size_and_monotonic_reader_options() {
    assert!(validate_message_byte_len(MAX_CAPNP_MESSAGE_BYTES, "shard").is_ok());
    assert!(validate_message_byte_len(MAX_CAPNP_MESSAGE_BYTES + 8, "shard").is_err());

    let mut samples = vec![0usize, 8, 64, 1_024, 65_536, 1_048_576, 16 * 1024 * 1024];
    samples.push(MAX_CAPNP_MESSAGE_BYTES);
    for bytes_len in samples {
        let parse_opts = parse_reader_options(bytes_len);
        let view_opts = view_reader_options(bytes_len.div_ceil(8));
        let parse_limit = parse_opts.traversal_limit_in_words.unwrap();
        let view_limit = view_opts.traversal_limit_in_words.unwrap();
        assert!(
            view_limit >= parse_limit,
            "view limit {view_limit} < parse limit {parse_limit} for {bytes_len} bytes"
        );
    }

    // Ensure registry entry type import stays exercised for completeness.
    let _ = std::mem::size_of::<RegistryEntryRecord>();
    let _ = EntityKind::Station;
}

#[test]
fn returns_typed_shard_load_errors_for_mismatch_and_invalid_inputs() {
    // Mismatched schemaVersion for shard
    let mut shard_msg = capnp::message::Builder::new_default();
    shard_msg
        .init_root::<feed_schedule_shard::Builder<'_>>()
        .set_schema_version(SHARD_SCHEMA_VERSION + 1);
    let shard_bad_ver = serialize::write_message_to_words(&shard_msg);
    let shard_err = LoadedShard::from_bytes(&shard_bad_ver)
        .err()
        .expect("shard schema mismatch must error");
    assert_eq!(
        shard_err,
        ShardLoadError::SchemaMismatch {
            found: SHARD_SCHEMA_VERSION + 1,
            expected: SHARD_SCHEMA_VERSION,
        }
    );
    assert_eq!(
        shard_err.to_string(),
        format!(
            "unsupported schemaVersion {} (expected {SHARD_SCHEMA_VERSION})",
            SHARD_SCHEMA_VERSION + 1
        )
    );
    assert_eq!(String::from(shard_err.clone()), shard_err.to_string());

    // Mismatched schemaVersion for transfer graph
    let mut tg_msg = capnp::message::Builder::new_default();
    tg_msg
        .init_root::<transfer_graph::Builder<'_>>()
        .set_schema_version(TRANSFER_GRAPH_SCHEMA_VERSION + 1);
    let tg_bad_ver = serialize::write_message_to_words(&tg_msg);
    let tg_err = LoadedTransferGraph::from_bytes(&tg_bad_ver)
        .err()
        .expect("transfer graph schema mismatch must error");
    assert_eq!(
        tg_err,
        ShardLoadError::SchemaMismatch {
            found: TRANSFER_GRAPH_SCHEMA_VERSION + 1,
            expected: TRANSFER_GRAPH_SCHEMA_VERSION,
        }
    );
    assert_eq!(
        read_transfer_graph_capnp(&tg_bad_ver)
            .expect_err("read_transfer_graph_capnp schema mismatch must error"),
        tg_err
    );

    // Unaligned and corrupt payloads return ShardLoadError::Invalid
    for bad in [&[1u8, 2, 3][..], &[0xffu8; 16][..], &[][..]] {
        assert!(matches!(
            LoadedShard::from_bytes(bad),
            Err(ShardLoadError::Invalid(_))
        ));
        assert!(matches!(
            LoadedTransferGraph::from_bytes(bad),
            Err(ShardLoadError::Invalid(_))
        ));
        assert!(matches!(
            read_transfer_graph_capnp(bad),
            Err(ShardLoadError::Invalid(_))
        ));
    }

    // String <-> ShardLoadError round-trip
    let from_str = ShardLoadError::from("boom".to_string());
    assert_eq!(from_str, ShardLoadError::Invalid("boom".to_string()));
    assert_eq!(String::from(from_str), "boom");
}
