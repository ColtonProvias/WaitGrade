import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {
  CHANGES_XML_MAX_BYTES,
  escapeXml,
  renderChangelogAtomXml,
} from '../src/core/changelog-atom.js';
import type {ChangelogData} from '../src/core/types.js';
import {ensureBaselineChangelog} from './changelog-diff.js';
import {DEFAULT_DATA_V1_DIR, REPO_ROOT, takeArg} from './lib/cli-utils.js';

export {CHANGES_XML_MAX_BYTES, escapeXml, renderChangelogAtomXml};

/**
 * Reads `changelog.json` from `dataDir` (optionally creating a baseline first) and
 * writes Atom 1.0 XML atomically to `outPath`.
 */
export function writeChangelogAtomXml(
  dataDir: string,
  outPath: string,
  ensureBaseline = false,
): {bytes: number; entries: number} {
  const changelog = ensureBaseline
    ? ensureBaselineChangelog(dataDir)
    : (JSON.parse(
        readFileSync(join(dataDir, 'changelog.json'), 'utf-8'),
      ) as ChangelogData);
  const xml = renderChangelogAtomXml(changelog);
  mkdirSync(dirname(outPath), {recursive: true});
  const tmpPath = `${outPath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmpPath, xml, 'utf-8');
    renameSync(tmpPath, outPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
  const entryCount = (xml.match(/<entry>/g) ?? []).length;
  return {
    bytes: new TextEncoder().encode(xml).byteLength,
    entries: entryCount,
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  const ensure = argv.includes('--ensure');
  const dataDirArg = takeArg(argv, '--data-dir');
  const outArg = takeArg(argv, '--out');
  const dataDir = dataDirArg ? resolve(dataDirArg) : DEFAULT_DATA_V1_DIR;
  if (ensure && !outArg) {
    const changelog = ensureBaselineChangelog(dataDir);
    console.log(
      `[changelog-rss] Ensured baseline changelog (${changelog.days.length} day(s))`,
    );
    return;
  }
  const outPath = outArg
    ? resolve(outArg)
    : join(REPO_ROOT, 'public', 'changes.xml');
  const res = writeChangelogAtomXml(dataDir, outPath, ensure);
  console.log(
    `[changelog-rss] Wrote ${outPath} (${res.entries} entries, ${(res.bytes / 1024).toFixed(1)} KB)`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main();
}
