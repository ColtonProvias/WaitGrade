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
 * Lists cap entries present in `head` that are neither in `base` nor renamed
 * from an existing entry in `base`.
 */
export function listNewCapCandidates(
  base: CapManifestSections,
  head: CapManifestSections,
  renames?: ReadonlyMap<string, string>,
): {eslint: string[]; nonEslint: string[]} {
  const candidates: {eslint: string[]; nonEslint: string[]} = {
    eslint: [],
    nonEslint: [],
  };
  for (const section of CAP_SECTIONS) {
    const baseMap = base[section];
    for (const file of Object.keys(head[section])) {
      if (Object.hasOwn(baseMap, file)) {
        continue;
      }
      const oldFile = renames?.get(file);
      if (oldFile !== undefined && Object.hasOwn(baseMap, oldFile)) {
        continue;
      }
      candidates[section].push(file);
    }
  }
  return candidates;
}

/**
 * Returns `true` when `file` existed at `baseRef` and has zero diff against
 * `baseRef` in the working tree.
 */
export function isUnmodifiedFromBase(
  rootDir: string,
  baseRef: string,
  file: string,
): boolean {
  try {
    execFileSync('git', ['cat-file', '-e', `${baseRef}:${file}`], {
      cwd: rootDir,
      stdio: 'ignore',
    });
  } catch {
    return false;
  }
  const diff = execFileSync(
    'git',
    ['diff', '--no-ext-diff', '--name-only', baseRef, '--', file],
    {cwd: rootDir, encoding: 'utf8'},
  );
  return diff.trim() === '';
}

/**
 * Compares candidate caps against a base manifest, blocking cap increases and
 * new legacy allowlist entries while allowing unchanged, lowered, removed,
 * pure-rename entries (when the cap does not exceed the previous path's cap),
 * and grandfathered unmodified pre-existing files at or below their exact base
 * line count.
 */
export function compareCapsAgainstBase(
  base: CapManifestSections,
  head: CapManifestSections,
  renames?: ReadonlyMap<string, string>,
  grandfatheredCaps?: Partial<CapManifestSections>,
): string[] {
  const errors: string[] = [];
  for (const section of CAP_SECTIONS) {
    const baseMap = base[section];
    const grandfatheredMap = grandfatheredCaps?.[section];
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
      const grandfatheredMax =
        grandfatheredMap !== undefined && Object.hasOwn(grandfatheredMap, file)
          ? grandfatheredMap[file]
          : undefined;
      if (grandfatheredMax !== undefined) {
        if (headCap > grandfatheredMax) {
          errors.push(
            `${section} "${file}": grandfathered cap (${headCap}) exceeds unmodified base line count (${grandfatheredMax}).`,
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

function compareWithGrandfathered(
  rootDir: string,
  baseRef: string,
  base: CapManifestSections,
  head: CapManifestSections,
  renames: ReadonlyMap<string, string>,
  candidates: {eslint: string[]; nonEslint: string[]},
  currentCounts?: Partial<CapManifestSections>,
): string[] {
  const grandfatheredCaps: {
    eslint: Record<string, number>;
    nonEslint: Record<string, number>;
  } = {eslint: {}, nonEslint: {}};
  for (const section of CAP_SECTIONS) {
    const counts = currentCounts?.[section];
    if (counts === undefined) {
      continue;
    }
    for (const file of candidates[section]) {
      const count = Object.hasOwn(counts, file) ? counts[file] : undefined;
      if (count !== undefined && isUnmodifiedFromBase(rootDir, baseRef, file)) {
        grandfatheredCaps[section][file] = count;
      }
    }
  }
  return compareCapsAgainstBase(base, head, renames, grandfatheredCaps);
}

/**
 * Validates candidate caps against the manifest and renames from `baseRef`.
 * When `currentCounts` is supplied, new entries for files unmodified since
 * `baseRef` may be grandfathered at or below their exact current count.
 */
export function checkCapsAgainstBaseRef(
  rootDir: string,
  baseRef: string,
  head: CapManifestSections,
  manifestRelPath = 'file-size-caps.json',
  currentCounts?: Partial<CapManifestSections>,
): string[] {
  const base = readBaseManifest(rootDir, baseRef, manifestRelPath);
  const renames = listRenamedFiles(rootDir, baseRef);
  const candidates = listNewCapCandidates(base, head, renames);
  return compareWithGrandfathered(
    rootDir,
    baseRef,
    base,
    head,
    renames,
    candidates,
    currentCounts,
  );
}

/**
 * Validates candidate caps against `baseRef`, invoking `measureEslint` only
 * when new ESLint cap candidates exist and reusing a single git read.
 */
export async function checkCapsWithEslint(
  rootDir: string,
  baseRef: string,
  head: CapManifestSections,
  manifestRelPath: string,
  nonEslintCounts: Readonly<Record<string, number>>,
  measureEslint: (files: readonly string[]) => Promise<Record<string, number>>,
): Promise<string[]> {
  const base = readBaseManifest(rootDir, baseRef, manifestRelPath);
  const renames = listRenamedFiles(rootDir, baseRef);
  const candidates = listNewCapCandidates(base, head, renames);
  const eslintCounts =
    candidates.eslint.length > 0 ? await measureEslint(candidates.eslint) : {};
  return compareWithGrandfathered(
    rootDir,
    baseRef,
    base,
    head,
    renames,
    candidates,
    {eslint: eslintCounts, nonEslint: nonEslintCounts},
  );
}
