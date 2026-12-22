# GTFS Parser Spike: `gtfs-structures` vs. Hand-Rolled `csv`

## TL;DR

- Benchmarked `gtfs-structures` `0.52.1` against `tools/gtfs-compiler/src/gtfs.rs`'s
  hand-rolled `csv` + `zip` parser on `tests/fixtures/mini_gtfs.zip`, a 100k-row
  synthetic feed, and dirty real-world quirk feeds.
- `gtfs-structures` fails on `mini_gtfs.zip` (`MissingFile("agency.txt")`), uses
  3.25× more peak RSS (`31.2 MB` vs. `9.6 MB`), and expands dependency edges 5×
  (`302` vs. `60`, pulling in `reqwest v0.13.5` by default).
- **Recommendation: `targeted helper`** — keep `gtfs.rs` and add small parsers
  for `transfers.txt` `transfer_type` and `frequencies.txt` instead of
  adopting `gtfs-structures`.

## Architecture

- Current compiler (`tools/gtfs-compiler/src/gtfs.rs:336-382`) streams zip
  entries through `csv::ReaderBuilder` with `flexible(true)`, `Trim::All`, and
  UTF-8 BOM stripping (`strip_bom` at `gtfs.rs:328`).
- Calendar math (`tools/gtfs-compiler/src/calendar.rs:1-100`) uses Howard
  Hinnant civil-day arithmetic with zero external dependencies, matching JS
  `Date.getUTCDay()`.
- Current `gtfs.rs` parses:
  - `routes.txt`, `stops.txt` (with `location_type`/`parent_station` and
    `stop_timezone` resolution).
  - `trips.txt` (filtered by `RouteFilter` at `gtfs.rs:212`).
  - `stop_times.txt` (`>24:00:00` times via `parse_gtfs_time` at `gtfs.rs:190`,
    `pickup_type`/`drop_off_type`, `shape_dist_traveled` interpolation at
    `gtfs.rs:667-715`).
  - `calendar.txt`, `calendar_dates.txt` (`exception_type` `1`/`2`).
  - `transfers.txt` (`from_stop_id`, `to_stop_id`, `min_transfer_time` — drops
    `transfer_type` at `gtfs.rs:756`).
- Current `gtfs.rs` does **not** parse `frequencies.txt` or
  `transfers.txt` `transfer_type`.
- `gtfs-structures` `0.52.1` deserializes full in-memory object graphs
  (`GtfsReader`) with `default = ["read-url"]` (enabling `reqwest`), plus strict
  required-file validation.

## Data Flow

- **Current (`targeted helper` path):**
  - `ZipArchive` reads only required `.txt` entries into memory
    (`gtfs.rs:436-471`).
  - `read_csv_table` scans rows once directly into `IndexMap` / `Vec` structs
    with no intermediate serde AST.
  - Adding `transfer_type` reads one extra column in the existing
    `transfers.txt` closure (`gtfs.rs:756`).
  - Adding `frequencies.txt` optionally expands template trips when present.
- **`gtfs-structures` path (rejected):**
  - Parses all standard GTFS files strictly (including `agency.txt`) into
    library structs, then would require a second conversion pass into
    WaitGrade's `RawStop` / `TripStopTuple` / `CanonicalStationMeta` structures.
  - Leaves untimed intermediate stops as `None`, still requiring WaitGrade's
    `shape_dist_traveled` interpolation (`gtfs.rs:667-715`).

## File/Interface Contracts

- `tools/gtfs-compiler/src/gtfs.rs:93`:
  - Extend `pub struct TransferRule` with `pub transfer_type: u8` (default `0`
    when column absent or blank; retain `0`, `1`, `2`, `3`).
- `tools/gtfs-compiler/src/gtfs.rs:436`:
  - Add `"frequencies.txt"` to the `needed` zip entry filter when implementing
    frequency-based feed expansion (`exact_times = 0 | 1`).
- `tools/gtfs-compiler/src/calendar.rs`:
  - Keep unchanged; no third-party date crate required.
- `tools/gtfs-compiler/Cargo.toml`:
  - Keep unchanged (no `gtfs-structures` dependency added).

## Trade-offs

| Metric / Behavior | `gtfs-structures 0.52.1` | Hand-Rolled `csv` (`gtfs.rs`) |
| --- | --- | --- |
| Normal dep edges (`cargo tree`) | `302` (includes `reqwest v0.13.5`) | `60` (entire `gtfs-compiler`) |
| Clean release compile time | `164.64s` (`365.6 MB` peak RSS) | Already in workspace; no added deps |
| `mini_gtfs.zip` (`4.1 KB`) | **Fail** (`MissingFile("agency.txt")`) | **Pass** (`0.93 ms`, `9.6 MB` RSS) |
| `bench_large.zip` (`100k` stop_times) | `178.81 ms` parse, `31.2 MB` RSS | `160.79 ms` parse, `9.6 MB` RSS |
| `dirty_quirks.zip` (no `agency.txt`, BOM, `>24h`) | **Fail** (`MissingFile("agency.txt")`) | **Pass** (`0.56 ms`, `9.6 MB` RSS) |
| `dirty_missing_times.zip` (blank mid-stop) | **Pass** (`4.89 ms`, no interp) | **Pass** (`4.62 ms`, interp in `gtfs.rs`) |
| `transfer_type = 0,1,2,3` retention | Built-in (`stop.transfers`) | Trivial 4-line addition in `gtfs.rs:756` |
| `frequencies.txt` (`exact_times = 0,1`) | Built-in (`trip.frequencies`) | Small optional helper needed |
| `>24:00:00` times (`25:56:00`) | Handled (`93360s`) | Handled (`parse_gtfs_time`) |
| Real-world dirty-feed tolerance | Strict (rejects missing `agency.txt`) | Flexible (`flexible(true)`, BOM strip) |

- **Why `targeted helper` wins:**
  - WaitGrade's `csv` parser is faster, uses 3.25× less memory on a 100k-row
    feed, avoids a 5× dependency increase, and handles minimal/dirty GTFS
    archives that `gtfs-structures` rejects.
  - Note: disabling `default-features` on `gtfs-structures` removes `reqwest`,
    but does not fix strict `agency.txt` rejection, 3× RSS overhead, or the
    need for a conversion pass.
  - Note: the `bench_csv` baseline mirrors `gtfs.rs`'s streaming `csv` reader
    without stop clustering or interpolation; full `gtfs.rs` work would execute
    in either approach after parsing.

## Verification

- Isolated benchmark crate lived strictly outside the repository at
  `/tmp/gtfs-structures-spike` (deleted or left outside git).
- Benchmark fixture `bench_large.zip` (`603,129` bytes) contained `500` stops
  (`20` parent stations), `10` routes, `5,000` trips, `100,000` `stop_times`
  (with UTF-8 BOM and `>25:00:00` times), `calendar_dates.txt` (`1`/`2`
  exceptions), `transfers.txt` (`transfer_type = 0,1,2,3`), and
  `frequencies.txt` (`exact_times = 0,1`).
- Per-child peak RSS (`ru_maxrss`) and wall-clock time measured via Python
  `os.wait4` across release binaries:
  - `mini_gtfs.zip`: `gtfs-structures` exited `1` (`MissingFile("agency.txt")`);
    `hand-rolled-csv` exited `0` (`0.93 ms`, `9,600 KB` RSS).
  - `bench_large.zip`: `gtfs-structures` exited `0` (`178.81 ms`, `31,248 KB`
    RSS, `t0=1 t1=2 t2=2 t3=1`, `freq_trips=2`, `max_arr_secs=93360`);
    `hand-rolled-csv` exited `0` (`160.79 ms`, `9,600 KB` RSS).
  - `dirty_quirks.zip`: `gtfs-structures` exited `1`
    (`MissingFile("agency.txt")`); `hand-rolled-csv` exited `0` (`0.56 ms`).
  - `dirty_missing_times.zip`: both exited `0` (`4.89 ms` vs. `4.62 ms`).
- Dependency count measured via
  `cargo tree --edges normal | wc -l`: `60` (`tools/gtfs-compiler`) vs. `302`
  (`gtfs-structures 0.52.1` default features).
