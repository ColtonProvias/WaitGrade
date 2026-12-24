/**
 * Checks the license of every npm package in `package-lock.json` against an
 * allowlist, with named exceptions for packages that were reviewed individually.
 * Rust crates are checked separately by `cargo-deny` (see `deny.toml`).
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** SPDX license identifiers accepted for any package. */
export const ALLOWED_LICENSES: ReadonlySet<string> = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'OFL-1.1',
  'PSF-2.0',
]);

/** A package (or family of platform packages) whose license was reviewed individually. */
export interface LicenseException {
  readonly name?: string;
  readonly prefix?: string;
  readonly reason: string;
}

/** Reviewed exceptions, each with the reason it is allowed. */
export const LICENSE_EXCEPTIONS: readonly LicenseException[] = [
  {
    prefix: '@img/sharp-',
    reason:
      "sharp's libvips binaries (LGPL), pulled in by Astro (optional) and Miniflare. The site doesn't use sharp (imageService: 'passthrough') and it isn't bundled into the Worker.",
  },
  {
    name: 'lightningcss',
    reason: 'CSS build tool (MPL-2.0), used at build time only.',
  },
  {
    prefix: 'lightningcss-',
    reason:
      'Platform builds of lightningcss (MPL-2.0), used at build time only.',
  },
  {
    name: 'axe-core',
    reason:
      'Accessibility checks in the E2E tests (MPL-2.0), used in development only.',
  },
  {
    name: '@axe-core/playwright',
    reason:
      'Playwright integration for axe-core accessibility CI tests (MPL-2.0), used in development and CI only.',
  },
];

interface LockPackage {
  readonly license?: string | {readonly type?: string};
}

/** A package whose license is neither allowed nor covered by an exception. */
export interface LicenseViolation {
  readonly name: string;
  readonly path: string;
  readonly license: string;
}

/** The result of checking every package in a lockfile. */
export interface LicenseReport {
  readonly checkedCount: number;
  readonly exceptedCount: number;
  readonly violations: readonly LicenseViolation[];
}

/**
 * Returns whether an SPDX expression is allowed: `A OR B` needs one allowed option,
 * `A AND B` needs every part allowed. Parenthesized expressions are left for manual
 * review instead of being guessed at.
 */
export function isLicenseAllowed(expression: string): boolean {
  if (/[()]/.test(expression)) {
    return false;
  }
  return expression
    .split(' OR ')
    .some((option) =>
      option.split(' AND ').every((id) => ALLOWED_LICENSES.has(id.trim())),
    );
}

/** Returns the package name for a `package-lock.json` key such as `node_modules/a/node_modules/@b/c`. */
export function packageNameFromLockPath(lockPath: string): string {
  const marker = 'node_modules/';
  return lockPath.slice(lockPath.lastIndexOf(marker) + marker.length);
}

function findException(name: string): LicenseException | undefined {
  return LICENSE_EXCEPTIONS.find(
    (e) =>
      e.name === name || (e.prefix !== undefined && name.startsWith(e.prefix)),
  );
}

/** Checks every package entry from a v2/v3 `package-lock.json` `packages` map. */
export function checkLockfileLicenses(
  packages: Readonly<Record<string, LockPackage>>,
): LicenseReport {
  let checkedCount = 0;
  let exceptedCount = 0;
  const violations: LicenseViolation[] = [];
  for (const [lockPath, meta] of Object.entries(packages)) {
    if (lockPath === '') {
      continue;
    }
    checkedCount += 1;
    const raw =
      typeof meta.license === 'object' ? meta.license.type : meta.license;
    const license = raw?.trim() || 'UNKNOWN';
    if (isLicenseAllowed(license)) {
      continue;
    }
    const name = packageNameFromLockPath(lockPath);
    if (findException(name)) {
      exceptedCount += 1;
      continue;
    }
    violations.push({name, path: lockPath, license});
  }
  return {checkedCount, exceptedCount, violations};
}

function main(): void {
  const lockPath = path.join(process.cwd(), 'package-lock.json');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
    packages?: Record<string, LockPackage>;
  };
  const report = checkLockfileLicenses(lock.packages ?? {});
  if (report.violations.length > 0) {
    for (const v of report.violations) {
      console.error(
        `ERROR: ${v.name} (${v.path}) is licensed ${v.license}, which is not allowed. Review it and add it to ALLOWED_LICENSES or LICENSE_EXCEPTIONS in scripts/check-licenses.ts.`,
      );
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `License check OK: ${report.checkedCount} npm packages checked, ${report.exceptedCount} covered by reviewed exceptions.`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
