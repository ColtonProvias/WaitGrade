/**
 * @fileoverview Tests the pruning safety limits in computeR2SyncPlan, which apply to
 * every prefix now that the retired-prefix exemption is gone (#382).
 */

import {describe, expect, it} from 'vitest';
import {
  MIN_SAFE_LOCAL_FILES,
  computeR2SyncPlan,
  type ManifestEntry,
} from './r2-diff.js';

function makeEntries(
  prefix: string,
  count: number,
): Record<string, ManifestEntry> {
  const out: Record<string, ManifestEntry> = {};
  for (let i = 0; i < count; i++) {
    out[`${prefix}${i}.json`] = {
      bytes: 100 + i,
      sha256: `${prefix}-${i}`,
    };
  }
  return out;
}

const LOCAL = makeEntries('agencies/a-', MIN_SAFE_LOCAL_FILES);
/** 50 kept objects plus 125 formerly exempt ones: deleting those is 71.4%. */
const REMOTE_WITH_FORMER_RETIRED_PREFIXES = {
  ...LOCAL,
  ...makeEntries('stations/s-', 60),
  ...makeEntries('trips/t-', 40),
  ...makeEntries('lines/l-', 25),
};

describe('computeR2SyncPlan pruning safety', () => {
  it('plans the deletion of every remote-only object', () => {
    const plan = computeR2SyncPlan(LOCAL, REMOTE_WITH_FORMER_RETIRED_PREFIXES);

    expect(plan.toDelete).toHaveLength(125);
  });

  it('blocks pruning over 30% of objects under stations/, trips/, and lines/', () => {
    const plan = computeR2SyncPlan(LOCAL, REMOTE_WITH_FORMER_RETIRED_PREFIXES);

    expect(plan.pruneBlockedReason).toContain(
      'Refusing to prune 125/175 R2 objects (71.4% > 30% safety cap)',
    );
  });

  it('allows pruning exactly 30% of remote objects', () => {
    const local = makeEntries('agencies/a-', 70);

    const plan = computeR2SyncPlan(local, {
      ...local,
      ...makeEntries('stations/s-', 30),
    });

    expect(plan.pruneBlockedReason).toBeNull();
  });

  it('prunes past the cap with forcePrune', () => {
    const plan = computeR2SyncPlan(LOCAL, REMOTE_WITH_FORMER_RETIRED_PREFIXES, {
      forcePrune: true,
    });

    expect(plan.pruneBlockedReason).toBeNull();
  });

  it('blocks pruning when the local file count is below MIN_SAFE_LOCAL_FILES', () => {
    const local = makeEntries('agencies/a-', MIN_SAFE_LOCAL_FILES - 1);

    const plan = computeR2SyncPlan(local, {
      ...local,
      ...makeEntries('stations/s-', 20),
    });

    expect(plan.pruneBlockedReason).toContain(
      `< ${MIN_SAFE_LOCAL_FILES} safety minimum`,
    );
  });
});
