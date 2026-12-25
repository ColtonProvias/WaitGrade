import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {resolveCueBinary} from '../scripts/load-config.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CUE_BIN = resolveCueBinary();

function runCueVetNegative(
  overlayRelPath: string,
  overlayContent: string,
): boolean {
  const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-cue-neg-'));
  try {
    cpSync(join(REPO_ROOT, 'cue.mod'), join(tempRoot, 'cue.mod'), {
      recursive: true,
    });
    cpSync(join(REPO_ROOT, 'config'), join(tempRoot, 'config'), {
      recursive: true,
    });
    writeFileSync(join(tempRoot, overlayRelPath), overlayContent, 'utf-8');
    try {
      execFileSync(CUE_BIN, ['vet', '-c', './config/...'], {
        cwd: tempRoot,
        stdio: 'pipe',
      });
      return true;
    } catch {
      return false;
    }
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
}

describe('CUE feed registry civic-link validation', () => {
  it(
    'rejects non-HTTPS, whitespace, and unpaired civic link fields across feeds',
    {timeout: 30_000},
    () => {
      function makeCivicProbeFeed(id: string, extraLines: string): string {
        return `package feeds
feeds: "${id}": {
  id: "${id}"
  file: "${id}.zip"
  name: "Civic Probe"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Civic Probe Transit"
  agencyUrl: "https://example.org/probe"
  termsUrl: "https://example.org/probe/terms"
  licenseName: "Open Data"
  license: { name: "Open Data", url: "https://example.org/probe/terms" }
  attributionText: "Data provided by Civic Probe Transit."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: "Probe rail."
    excludedSummary: "Local bus."
  }
  ${extraLines}
}
`;
      }

      expect(
        runCueVetNegative(
          'config/feeds/civic_ok_comment_only.cue',
          makeCivicProbeFeed(
            'civic-ok-comment-only',
            'publicCommentUrl: "https://example.org/comment"',
          ),
        ),
      ).toBe(true);

      expect(
        runCueVetNegative(
          'config/feeds/civic_http_comment.cue',
          makeCivicProbeFeed(
            'civic-http-comment',
            'publicCommentUrl: "http://example.org/comment"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_http_advocacy.cue',
          makeCivicProbeFeed(
            'civic-http-advocacy',
            `riderAdvocacyUrl: "http://example.org/advocacy"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/civic_js_comment.cue',
          makeCivicProbeFeed(
            'civic-js-comment',
            'publicCommentUrl: "javascript:alert(1)"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_js_advocacy.cue',
          makeCivicProbeFeed(
            'civic-js-advocacy',
            `riderAdvocacyUrl: "javascript:void(0)"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/civic_ws_comment.cue',
          makeCivicProbeFeed(
            'civic-ws-comment',
            'publicCommentUrl: "https://example.org/public comment"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_ws_advocacy.cue',
          makeCivicProbeFeed(
            'civic-ws-advocacy',
            `riderAdvocacyUrl: "https://example.org/riders union"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/civic_adv_url_without_label.cue',
          makeCivicProbeFeed(
            'civic-adv-url-only',
            'riderAdvocacyUrl: "https://example.org/advocacy"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_adv_label_without_url.cue',
          makeCivicProbeFeed(
            'civic-adv-label-only',
            'riderAdvocacyLabel: "Example Riders"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_comment_label_without_url.cue',
          makeCivicProbeFeed(
            'civic-comment-label-only',
            'publicCommentLabel: "Board Public Comment"',
          ),
        ),
      ).toBe(false);
    },
  );
});
