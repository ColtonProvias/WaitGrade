//! Single-allocation regression tests for `waitgrade-wasm` Cap'n Proto loaders.

use super::schema_gate_tests::{
    make_synthetic_shard, patch_root_schema_version, read_result_string,
};
use super::*;
use waitgrade_core::types::{TransferEdgeRecord, TransferGraphFile, TransferKind};

mod alloc_count {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    struct CountingAllocator;

    static TRACK_THRESHOLD: AtomicUsize = AtomicUsize::new(0);
    static TRACK_COUNT: AtomicUsize = AtomicUsize::new(0);
    static TRACK_LOCK: Mutex<()> = Mutex::new(());

    #[global_allocator]
    static GLOBAL_ALLOC: CountingAllocator = CountingAllocator;

    impl CountingAllocator {
        // Uses only atomics (never `thread_local!`) to avoid re-entrancy inside `GlobalAlloc`.
        #[inline]
        fn record(size: usize) {
            let threshold = TRACK_THRESHOLD.load(Ordering::Relaxed);
            if threshold > 0 && size >= threshold {
                TRACK_COUNT.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    unsafe impl GlobalAlloc for CountingAllocator {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            Self::record(layout.size());
            System.alloc(layout)
        }

        unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
            Self::record(layout.size());
            System.alloc_zeroed(layout)
        }

        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            System.dealloc(ptr, layout);
        }

        unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
            let threshold = TRACK_THRESHOLD.load(Ordering::Relaxed);
            if threshold > 0 && new_size >= threshold && layout.size() < threshold {
                TRACK_COUNT.fetch_add(1, Ordering::Relaxed);
            }
            System.realloc(ptr, layout, new_size)
        }
    }

    struct ResetGuard;

    impl Drop for ResetGuard {
        fn drop(&mut self) {
            TRACK_THRESHOLD.store(0, Ordering::SeqCst);
        }
    }

    pub fn lock() -> std::sync::MutexGuard<'static, ()> {
        TRACK_LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn count_allocations_at_least<R>(
        _lock: &std::sync::MutexGuard<'static, ()>,
        threshold: usize,
        f: impl FnOnce() -> R,
    ) -> (R, usize) {
        TRACK_COUNT.store(0, Ordering::SeqCst);
        TRACK_THRESHOLD.store(threshold, Ordering::SeqCst);
        let _reset = ResetGuard;
        let out = f();
        let count = TRACK_COUNT.load(Ordering::SeqCst);
        (out, count)
    }
}

/// Builds a >= 256 KiB transfer graph whose size is dominated by per-edge label strings
/// so decoded `Vec` and `HashMap` tables stay well below `raw.len()`.
fn make_large_transfer_graph_bytes(n_edges: usize, label_len: usize) -> Vec<u8> {
    let label = "x".repeat(label_len);
    let edges = (0..n_edges)
        .map(|i| TransferEdgeRecord {
            from_feed: "f1".to_string(),
            from_stop_id: format!("FROM_STOP_{i:05}"),
            to_feed: "f2".to_string(),
            to_stop_id: format!("TO_STOP_{i:05}"),
            walk_min: 3,
            kind: TransferKind::SameComplex,
            label: Some(label.clone()),
            transfer_type: 2,
            guaranteed: false,
        })
        .collect();
    waitgrade_core::transfer_graph_io::write_transfer_graph_capnp(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges,
    })
    .expect("encode large transfer graph")
}

#[test]
fn load_shard_decodes_in_single_allocation_and_gates_errors() {
    let lock = alloc_count::lock();
    let shard = make_synthetic_shard("single-alloc-ok", 4_000);
    let raw = waitgrade_core::shard_io::write_shard_capnp(&shard.to_owned_shard().expect("shard"))
        .expect("encode large shard");
    assert!(
        raw.len() >= 256 * 1024,
        "expected >= 256 KiB shard, got {}",
        raw.len()
    );

    let ok_id = b"single-alloc-ok";
    let (rc, allocs) = alloc_count::count_allocations_at_least(&lock, raw.len(), || unsafe {
        load_shard(ok_id.as_ptr(), ok_id.len(), raw.as_ptr(), raw.len())
    });
    assert_eq!(rc, 0);
    assert_eq!(
        allocs, 1,
        "load_shard must allocate payload buffer exactly once"
    );
    assert_eq!(unsafe { has_shard(ok_id.as_ptr(), ok_id.len()) }, 1);

    let patched = patch_root_schema_version(raw, SHARD_SCHEMA_VERSION, SHARD_SCHEMA_VERSION + 1);
    let bad_ver_id = b"single-alloc-bad-ver";
    let (rc_ver, allocs_ver) =
        alloc_count::count_allocations_at_least(&lock, patched.len(), || unsafe {
            load_shard(
                bad_ver_id.as_ptr(),
                bad_ver_id.len(),
                patched.as_ptr(),
                patched.len(),
            )
        });
    assert_eq!(rc_ver, -2);
    assert_eq!(
        read_result_string(),
        format!(
            "unsupported shard schemaVersion {}",
            SHARD_SCHEMA_VERSION + 1
        )
    );
    assert!(
        allocs_ver <= 1,
        "schema mismatch must allocate at most once, got {allocs_ver}"
    );
    assert_eq!(
        unsafe { has_shard(bad_ver_id.as_ptr(), bad_ver_id.len()) },
        0
    );

    let corrupt = &patched[..patched.len() / 2];
    let corrupt_id = b"single-alloc-corrupt";
    let rc_corrupt = unsafe {
        load_shard(
            corrupt_id.as_ptr(),
            corrupt_id.len(),
            corrupt.as_ptr(),
            corrupt.len(),
        )
    };
    assert_eq!(rc_corrupt, -1);
    assert_eq!(
        unsafe { has_shard(corrupt_id.as_ptr(), corrupt_id.len()) },
        0
    );
}

#[test]
fn load_transfer_graph_decodes_in_single_allocation_and_gates_errors() {
    let lock = alloc_count::lock();
    let raw = make_large_transfer_graph_bytes(256, 1_500);
    assert!(
        raw.len() >= 256 * 1024,
        "expected >= 256 KiB transfer graph, got {}",
        raw.len()
    );

    let region = b"single-alloc-region";
    let (rc_reg, allocs_reg) =
        alloc_count::count_allocations_at_least(&lock, raw.len(), || unsafe {
            load_transfer_graph_region(region.as_ptr(), region.len(), raw.as_ptr(), raw.len())
        });
    assert_eq!(rc_reg, 1);
    assert_eq!(
        allocs_reg, 1,
        "load_transfer_graph_region must allocate payload buffer exactly once"
    );
    assert_eq!(
        unsafe { has_transfer_graph_region(region.as_ptr(), region.len()) },
        1
    );

    let (rc_global, allocs_global) =
        alloc_count::count_allocations_at_least(&lock, raw.len(), || unsafe {
            load_transfer_graph(raw.as_ptr(), raw.len())
        });
    assert_eq!(rc_global, 1);
    assert_eq!(
        allocs_global, 1,
        "load_transfer_graph must allocate payload buffer exactly once"
    );
    assert_eq!(has_transfer_graph(), 1);

    let patched = patch_root_schema_version(
        raw,
        TRANSFER_GRAPH_SCHEMA_VERSION,
        TRANSFER_GRAPH_SCHEMA_VERSION + 1,
    );
    let bad_region = b"single-alloc-bad-tg";
    let (rc_ver, allocs_ver) =
        alloc_count::count_allocations_at_least(&lock, patched.len(), || unsafe {
            load_transfer_graph_region(
                bad_region.as_ptr(),
                bad_region.len(),
                patched.as_ptr(),
                patched.len(),
            )
        });
    assert_eq!(rc_ver, -2);
    assert_eq!(
        read_result_string(),
        format!(
            "unsupported transfer graph schemaVersion {}",
            TRANSFER_GRAPH_SCHEMA_VERSION + 1
        )
    );
    assert!(
        allocs_ver <= 1,
        "schema mismatch must allocate at most once, got {allocs_ver}"
    );
    assert_eq!(
        unsafe { has_transfer_graph_region(bad_region.as_ptr(), bad_region.len()) },
        0
    );

    let corrupt = &patched[..patched.len() / 2];
    let rc_corrupt = unsafe {
        load_transfer_graph_region(
            bad_region.as_ptr(),
            bad_region.len(),
            corrupt.as_ptr(),
            corrupt.len(),
        )
    };
    assert_eq!(rc_corrupt, -1);
    assert!(
        read_result_string().starts_with("failed to parse TransferGraph Cap'n Proto: "),
        "unexpected error: {}",
        read_result_string()
    );
    assert_eq!(
        unsafe { has_transfer_graph_region(bad_region.as_ptr(), bad_region.len()) },
        0
    );
}
