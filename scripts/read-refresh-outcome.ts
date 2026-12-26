/**
 * Reads the scheduled refresh outcome JSON and reports whether material
 * changes require a Worker deployment. Defaults to `true` when the outcome
 * file is absent so deployments fail safe.
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Default path written by `npm run refresh:gtfs`. */
export const DEFAULT_OUTCOME_PATH = '.cache/feeds/refresh-outcome.json';

/** Parses `--path <file>` from CLI arguments. */
export function parseOutcomeArgs(argv: readonly string[]): {
  readonly path: string;
} {
  let outcomePath = DEFAULT_OUTCOME_PATH;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--path' && i + 1 < argv.length) {
      outcomePath = argv[++i];
    } else if (arg.startsWith('--path=')) {
      outcomePath = arg.slice('--path='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return {path: outcomePath};
}

/** Parsed summary of a scheduled refresh outcome file. */
export interface RefreshOutcomeSummary {
  readonly materialChanges: boolean;
  readonly changedFeedsCount: number;
}

/**
 * Reads `materialChanges` and `changedFeedsCount` from `filePath`.
 * Defaults fail-safe to `{materialChanges: true, changedFeedsCount: 1}` when
 * the outcome file does not exist so downstream parity/deploy checks still run.
 */
export function readRefreshOutcome(filePath: string): RefreshOutcomeSummary {
  if (!fs.existsSync(filePath)) {
    return {materialChanges: true, changedFeedsCount: 1};
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) {
    return {materialChanges: false, changedFeedsCount: 0};
  }
  const rec = parsed as Record<string, unknown>;
  const materialChanges = Boolean(rec.materialChanges);
  let changedFeedsCount: number;
  if (Array.isArray(rec.changedFeeds)) {
    changedFeedsCount = rec.changedFeeds.length;
  } else if (
    typeof rec.changedFeedsCount === 'number' &&
    Number.isFinite(rec.changedFeedsCount) &&
    rec.changedFeedsCount >= 0
  ) {
    changedFeedsCount = Math.floor(rec.changedFeedsCount);
  } else {
    changedFeedsCount = materialChanges ? 1 : 0;
  }
  return {materialChanges, changedFeedsCount};
}

/**
 * Returns `true` when `filePath` does not exist or when its JSON payload has
 * a truthy `materialChanges` field.
 */
export function readMaterialChanges(filePath: string): boolean {
  return readRefreshOutcome(filePath).materialChanges;
}

/** Writes `material_changes` and `changed_feeds_count` lines to `outputPath` if provided. */
export function writeGithubRefreshOutputs(
  outcome: RefreshOutcomeSummary,
  outputPath: string | undefined,
): void {
  if (outputPath !== undefined && outputPath.length > 0) {
    const value = outcome.materialChanges ? 'true' : 'false';
    fs.appendFileSync(
      outputPath,
      `material_changes=${value}\nchanged_feeds_count=${outcome.changedFeedsCount}\n`,
    );
  }
}

function main(): void {
  const {path: outcomePath} = parseOutcomeArgs(process.argv.slice(2));
  const outcome = readRefreshOutcome(outcomePath);
  const value = outcome.materialChanges ? 'true' : 'false';
  writeGithubRefreshOutputs(outcome, process.env.GITHUB_OUTPUT);
  console.log(value);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
