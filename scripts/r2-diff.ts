export interface ManifestEntry {
  bytes: number;
  sha256: string;
}

export interface SnapshotManifest {
  contentSha256?: string;
  generatedAt?: string;
  specVersion: '0.3' | '0.2' | '0.1';
  totalFiles: number;
  totalBytes: number;
  files: Record<string, ManifestEntry>;
}

export interface R2SyncOptions {
  force?: boolean;
  forcePrune?: boolean;
  minLocalFiles?: number;
  maxDeleteRatio?: number;
}

export interface R2SyncPlan {
  toUpload: string[];
  toDelete: string[];
  unchangedCount: number;
  pruneBlockedReason: string | null;
}

export const MIN_SAFE_LOCAL_FILES = 50;
export const MAX_SAFE_DELETE_RATIO = 0.3;

export function computeR2SyncPlan(
  localFiles: Record<string, ManifestEntry>,
  remoteFiles: Record<string, ManifestEntry>,
  opts: R2SyncOptions = {},
): R2SyncPlan {
  const force = Boolean(opts.force);
  const forcePrune = Boolean(opts.forcePrune);
  const minLocalFiles = opts.minLocalFiles ?? MIN_SAFE_LOCAL_FILES;
  const maxDeleteRatio = opts.maxDeleteRatio ?? MAX_SAFE_DELETE_RATIO;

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
  for (const key of remoteKeys) {
    if (!Object.prototype.hasOwnProperty.call(localFiles, key)) {
      toDelete.push(key);
    }
  }

  let pruneBlockedReason: string | null = null;
  if (toDelete.length > 0 && !forcePrune) {
    if (localKeys.length < minLocalFiles) {
      pruneBlockedReason = `Refusing to prune ${toDelete.length} R2 object(s): local manifest has only ${localKeys.length} file(s) (< ${minLocalFiles} safety minimum). Pass --force-prune to override.`;
    } else if (
      remoteKeys.length > 0 &&
      toDelete.length / remoteKeys.length > maxDeleteRatio
    ) {
      const pct = ((toDelete.length / remoteKeys.length) * 100).toFixed(1);
      const capPct = (maxDeleteRatio * 100).toFixed(0);
      pruneBlockedReason = `Refusing to prune ${toDelete.length}/${remoteKeys.length} R2 objects (${pct}% > ${capPct}% safety cap). Pass --force-prune to override.`;
    }
  }

  return {
    toUpload,
    toDelete,
    unchangedCount: localKeys.length - toUpload.length,
    pruneBlockedReason,
  };
}
