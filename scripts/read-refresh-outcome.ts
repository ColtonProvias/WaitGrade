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

/**
 * Returns `true` when `filePath` does not exist or when its JSON payload has
 * a truthy `materialChanges` field.
 */
export function readMaterialChanges(filePath: string): boolean {
  if (!fs.existsSync(filePath)) {
    return true;
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) {
    return false;
  }
  return Boolean((parsed as Record<string, unknown>).materialChanges);
}

function main(): void {
  const {path: outcomePath} = parseOutcomeArgs(process.argv.slice(2));
  const materialChanges = readMaterialChanges(outcomePath);
  const value = materialChanges ? 'true' : 'false';
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath !== undefined && outputPath.length > 0) {
    fs.appendFileSync(outputPath, `material_changes=${value}\n`);
  }
  console.log(value);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
