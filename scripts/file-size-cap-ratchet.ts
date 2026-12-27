/**
 * Monotonic ratchet checks comparing `file-size-caps.json` against a base git
 * ref so pull requests cannot raise existing caps or add new legacy entries.
 */

import {execFileSync} from 'node:child_process';

/** Persisted per-file cap sections stored in `file-size-caps.json`. */
export interface CapManifestSections {
  eslint: Readonly<Record<string, number>>;
  nonEslint: Readonly<Record<string, number>>;
}

const CAP_SECTIONS: ReadonlyArray<keyof CapManifestSections> = [
  'eslint',
  'nonEslint',
];

function validateBaseRef(ref: string): string {
  if (ref.length === 0 || ref.startsWith('-')) {
    throw new Error(
      `Invalid --base-ref value "${ref}": must be a non-empty git ref not starting with "-".`,
    );
  }
  return ref;
}

/**
 * Parses `--base-ref <ref>` or `--base-ref=<ref>` from CLI arguments.
 * Returns `null` when omitted and throws on missing or flag-like values.
 */
export function parseBaseRefArg(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base-ref') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error('Missing value for --base-ref.');
      }
      return validateBaseRef(next);
    }
    if (arg.startsWith('--base-ref=')) {
      return validateBaseRef(arg.slice('--base-ref='.length));
    }
  }
  return null;
}

/**
 * Compares candidate caps against a base manifest, blocking cap increases and
 * new legacy allowlist entries while allowing unchanged, lowered, removed, or
 * pure-rename entries (when the cap does not exceed the previous path's cap).
 */
export function compareCapsAgainstBase(
  base: CapManifestSections,
  head: CapManifestSections,
  renames?: ReadonlyMap<string, string>,
): string[] {
  const errors: string[] = [];
  for (const section of CAP_SECTIONS) {
    const baseMap = base[section];
    for (const [file, headCap] of Object.entries(head[section])) {
      if (Object.hasOwn(baseMap, file)) {
        const baseCap = baseMap[file];
        if (headCap > baseCap) {
          errors.push(
            `${section} "${file}": cap increased from ${baseCap} to ${headCap}.`,
          );
        }
        continue;
      }
      const oldFile = renames?.get(file);
      if (oldFile !== undefined && Object.hasOwn(baseMap, oldFile)) {
        const oldCap = baseMap[oldFile];
        if (headCap > oldCap) {
          errors.push(
            `${section} "${file}" (renamed from "${oldFile}"): cap increased from ${oldCap} to ${headCap}.`,
          );
        }
        continue;
      }
      errors.push(
        `${section} "${file}": new legacy cap (${headCap}) is not allowed; split the file instead of adding to file-size-caps.json.`,
      );
    }
  }
  return errors;
}

/** Reads and parses the cap manifest committed at `baseRef`. */
export function readBaseManifest(
  rootDir: string,
  baseRef: string,
  manifestRelPath = 'file-size-caps.json',
): CapManifestSections {
  const rawText = execFileSync(
    'git',
    ['show', `${baseRef}:${manifestRelPath}`],
    {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  const raw = JSON.parse(rawText) as Partial<CapManifestSections>;
  return {eslint: raw.eslint ?? {}, nonEslint: raw.nonEslint ?? {}};
}

/** Returns a `newPath -> oldPath` map for files renamed relative to `baseRef`. */
export function listRenamedFiles(
  rootDir: string,
  baseRef: string,
): Map<string, string> {
  const out = execFileSync(
    'git',
    [
      'diff',
      '--diff-filter=R',
      '--find-renames',
      '--name-status',
      '-z',
      baseRef,
    ],
    {cwd: rootDir, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024},
  );
  const renames = new Map<string, string>();
  const tokens = out.split('\0');
  for (let i = 0; i + 2 < tokens.length; i += 3) {
    const oldPath = tokens[i + 1].replaceAll('\\', '/');
    const newPath = tokens[i + 2].replaceAll('\\', '/');
    if (oldPath && newPath) {
      renames.set(newPath, oldPath);
    }
  }
  return renames;
}

/** Validates candidate caps against the manifest and renames from `baseRef`. */
export function checkCapsAgainstBaseRef(
  rootDir: string,
  baseRef: string,
  head: CapManifestSections,
  manifestRelPath = 'file-size-caps.json',
): string[] {
  const base = readBaseManifest(rootDir, baseRef, manifestRelPath);
  const renames = listRenamedFiles(rootDir, baseRef);
  return compareCapsAgainstBase(base, head, renames);
}
