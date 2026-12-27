/** Content size and SHA-256 verification metadata for a single published snapshot object. */
export interface ManifestEntry {
  bytes: number;
  sha256: string;
}

/** Canonical `v1/manifest.json` index tracking every file in a WaitGrade snapshot tree. */
export interface SnapshotManifest {
  contentSha256?: string;
  generatedAt?: string;
  specVersion: '0.4' | '0.3' | '0.2' | '0.1';
  totalFiles: number;
  totalBytes: number;
  files: Record<string, ManifestEntry>;
}

/** Options controlling R2 diff computation and safety guardrails against accidental mass pruning. */
export interface R2SyncOptions {
  /** Upload every local file regardless of remote checksum/size equality. */
  force?: boolean;
  /** Override safety checks that block stale deletions when local count is low or ratio is high. */
  forcePrune?: boolean;
  /** Minimum local snapshot count required before allowing deletions (default {@link MIN_SAFE_LOCAL_FILES}). */
  minLocalFiles?: number;
  /** Maximum fraction of non-retired remote objects allowed to be deleted in one sync (default {@link MAX_SAFE_DELETE_RATIO}). */
  maxDeleteRatio?: number;
  /** Key prefixes exempt from the delete ratio cap during legacy cutover (default {@link RETIRED_R2_PREFIXES}). */
  retiredPrefixes?: readonly string[];
}

/** Computed upload/delete plan returned by {@link computeR2SyncPlan}. */
export interface R2SyncPlan {
  /** Sorted relative paths missing remotely or differing in byte length / SHA-256. */
  toUpload: string[];
  /** Sorted relative paths present remotely but absent from `localFiles`. */
  toDelete: string[];
  /** Number of entries in `toDelete` matching `retiredPrefixes`. */
  retiredDeleteCount: number;
  /** Count of files identical between `localFiles` and `remoteFiles`. */
  unchangedCount: number;
  /** Non-null human-readable abort reason when deletions are blocked by safety limits. */
  pruneBlockedReason: string | null;
}

/** Minimum local snapshot file count required before automated R2 pruning is permitted. */
export const MIN_SAFE_LOCAL_FILES = 50;
/** Maximum share (`30%`) of active remote objects that may be pruned without `--force-prune`. */
export const MAX_SAFE_DELETE_RATIO = 0.3;
/** Legacy eager snapshot prefixes retired in favor of lazy server-side evaluation. */
export const RETIRED_R2_PREFIXES = ['stations/', 'trips/', 'lines/'] as const;

function matchesRetiredPrefix(
  key: string,
  retiredPrefixes: readonly string[],
): boolean {
  return retiredPrefixes.some((prefix) => key.startsWith(prefix));
}

/**
 * Computes a deterministic R2 upload and stale-object deletion plan from local and remote manifests.
 * Never mutates either map; populates `pruneBlockedReason` if deletions exceed safety thresholds
 * unless `opts.forcePrune` is true.
 */
export function computeR2SyncPlan(
  localFiles: Record<string, ManifestEntry>,
  remoteFiles: Record<string, ManifestEntry>,
  opts: R2SyncOptions = {},
): R2SyncPlan {
  const force = Boolean(opts.force);
  const forcePrune = Boolean(opts.forcePrune);
  const minLocalFiles = opts.minLocalFiles ?? MIN_SAFE_LOCAL_FILES;
  const maxDeleteRatio = opts.maxDeleteRatio ?? MAX_SAFE_DELETE_RATIO;
  const retiredPrefixes = opts.retiredPrefixes ?? RETIRED_R2_PREFIXES;

  const localKeys = Object.keys(localFiles).sort();
  const remoteKeys = Object.keys(remoteFiles).sort();

  const toUpload: string[] = [];
  for (const key of localKeys) {
    const localEntry = localFiles[key];
    const remoteEntry = remoteFiles[key];
    if (
      force ||
      !remoteEntry ||
      remoteEntry.sha256 !== localEntry.sha256 ||
      remoteEntry.bytes !== localEntry.bytes
    ) {
      toUpload.push(key);
    }
  }

  const toDelete: string[] = [];
  const retiredDeletes: string[] = [];
  const activeDeletes: string[] = [];
  let activeRemoteCount = 0;
  for (const key of remoteKeys) {
    const isRetired = matchesRetiredPrefix(key, retiredPrefixes);
    if (!isRetired) {
      activeRemoteCount++;
    }
    if (!Object.prototype.hasOwnProperty.call(localFiles, key)) {
      toDelete.push(key);
      if (isRetired) {
        retiredDeletes.push(key);
      } else {
        activeDeletes.push(key);
      }
    }
  }

  let pruneBlockedReason: string | null = null;
  if (toDelete.length > 0 && !forcePrune) {
    if (localKeys.length < minLocalFiles) {
      pruneBlockedReason = `Refusing to prune ${toDelete.length} R2 object(s): local manifest has only ${localKeys.length} file(s) (< ${minLocalFiles} safety minimum). Pass --force-prune to override.`;
    } else if (
      activeRemoteCount > 0 &&
      activeDeletes.length / activeRemoteCount > maxDeleteRatio
    ) {
      const pct = ((activeDeletes.length / activeRemoteCount) * 100).toFixed(1);
      const capPct = (maxDeleteRatio * 100).toFixed(0);
      pruneBlockedReason = `Refusing to prune ${activeDeletes.length}/${activeRemoteCount} active R2 objects (${pct}% > ${capPct}% safety cap). Pass --force-prune to override.`;
    }
  }

  return {
    toUpload,
    toDelete,
    retiredDeleteCount: retiredDeletes.length,
    unchangedCount: localKeys.length - toUpload.length,
    pruneBlockedReason,
  };
}
