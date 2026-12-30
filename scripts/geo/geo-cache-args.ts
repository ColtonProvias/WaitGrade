import {existsSync} from 'node:fs';
import {join} from 'node:path';

/** Options for resolving `--places` and `--boundaries` compiler CLI args. */
export interface ResolveGeoCacheArgsOptions {
  readonly geoCacheDir: string;
  readonly requireFiles?: boolean;
  readonly exists?: (filePath: string) => boolean;
}

/**
 * Resolves `--places` and `--boundaries` CLI flags for `gtfs-compiler` from
 * `.cache/geo/{places.tsv,admin-boundaries.json}`. Throws when `requireFiles`
 * is true and either artifact is absent so live builds never emit empty
 * `geo/*.places.json` files or skip WOF polygon boundaries silently.
 */
export function resolveGeoCacheArgs(
  opts: ResolveGeoCacheArgsOptions,
): string[] {
  const exists = opts.exists ?? existsSync;
  const requireFiles = opts.requireFiles ?? true;
  const placesPath = join(opts.geoCacheDir, 'places.tsv');
  const boundariesPath = join(opts.geoCacheDir, 'admin-boundaries.json');

  const hasPlaces = exists(placesPath);
  const hasBoundaries = exists(boundariesPath);

  const missing: string[] = [];
  if (!hasPlaces) {
    missing.push(placesPath);
  }
  if (!hasBoundaries) {
    missing.push(boundariesPath);
  }
  if (requireFiles && missing.length > 0) {
    throw new Error(
      `Missing required geo cache artifact(s): ${missing.join(', ')}. Run \`npm run build:geo\` first.`,
    );
  }

  const args: string[] = [];
  if (hasPlaces) {
    args.push('--places', placesPath);
  }
  if (hasBoundaries) {
    args.push('--boundaries', boundariesPath);
  }
  return args;
}
