/**
 * Rejects catch-all filenames across tracked git files.
 * Enforces domain-specific filenames matching what each file owns.
 */

import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const FORBIDDEN_FILENAME_PATTERN =
  /(^|\/)(utils?|helpers?|common|misc|shared)(\.[^/]+)?$/i;

/**
 * Returns every path whose basename (ignoring extensions) is a disallowed
 * catch-all name such as `utils`, `helper`, `common`, `misc`, or `shared`.
 */
export function findForbiddenFilenames(files: readonly string[]): string[] {
  return files.filter((file) => FORBIDDEN_FILENAME_PATTERN.test(file));
}

function main(): void {
  const output = execFileSync('git', ['ls-files'], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const trackedFiles = output.split(/\r?\n/).filter((line) => line.length > 0);
  const matches = findForbiddenFilenames(trackedFiles);
  if (matches.length > 0) {
    console.log(
      '::error::Catch-all filenames are disallowed. Rename each file below to a domain-specific name matching what it owns:',
    );
    for (const match of matches) {
      console.log(match);
    }
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
