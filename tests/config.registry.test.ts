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

describe('CUE agency civic-link validation', () => {
  it(
    'rejects non-HTTPS, whitespace, and unpaired civic link fields across agencies',
    {timeout: 30_000},
    () => {
      function makeCivicProbeAgency(id: string, extraLines: string): string {
        return `package agencies
agencies: "${id}": {
  id: "${id}"
  name: "Civic Probe Transit"
  region: "bay-area"
  websiteUrl: "https://example.org/probe"
  agencyUrl: "https://example.org/probe/dev"
  ${extraLines}
}
`;
      }

      expect(
        runCueVetNegative(
          'config/agencies/civic_ok_comment_only.cue',
          makeCivicProbeAgency(
            'civic-ok-comment-only',
            'publicCommentUrl: "https://example.org/comment"',
          ),
        ),
      ).toBe(true);

      expect(
        runCueVetNegative(
          'config/agencies/civic_http_comment.cue',
          makeCivicProbeAgency(
            'civic-http-comment',
            'publicCommentUrl: "http://example.org/comment"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/agencies/civic_http_advocacy.cue',
          makeCivicProbeAgency(
            'civic-http-advocacy',
            `riderAdvocacyUrl: "http://example.org/advocacy"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/agencies/civic_js_comment.cue',
          makeCivicProbeAgency(
            'civic-js-comment',
            'publicCommentUrl: "javascript:alert(1)"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/agencies/civic_js_advocacy.cue',
          makeCivicProbeAgency(
            'civic-js-advocacy',
            `riderAdvocacyUrl: "javascript:void(0)"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/agencies/civic_ws_comment.cue',
          makeCivicProbeAgency(
            'civic-ws-comment',
            'publicCommentUrl: "https://example.org/public comment"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/agencies/civic_ws_advocacy.cue',
          makeCivicProbeAgency(
            'civic-ws-advocacy',
            `riderAdvocacyUrl: "https://example.org/riders union"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/agencies/civic_adv_url_without_label.cue',
          makeCivicProbeAgency(
            'civic-adv-url-only',
            'riderAdvocacyUrl: "https://example.org/advocacy"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/agencies/civic_adv_label_without_url.cue',
          makeCivicProbeAgency(
            'civic-adv-label-only',
            'riderAdvocacyLabel: "Example Riders"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/agencies/civic_comment_label_without_url.cue',
          makeCivicProbeAgency(
            'civic-comment-label-only',
            'publicCommentLabel: "Board Public Comment"',
          ),
        ),
      ).toBe(false);
    },
  );
});
