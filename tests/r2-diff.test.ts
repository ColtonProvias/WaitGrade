import {describe, expect, it} from 'vitest';
import {
  MIN_SAFE_LOCAL_FILES,
  RETIRED_R2_PREFIXES,
  computeR2SyncPlan,
  type ManifestEntry,
} from '../scripts/r2-diff.js';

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

describe('computeR2SyncPlan retired prefix cutover safety', () => {
  it('exports stations/ and trips/ as default retired prefixes', () => {
    expect(RETIRED_R2_PREFIXES).toEqual(['stations/', 'trips/']);
  });

  it('allows pruning > 30% of remote objects when exclusively retired stations/ and trips/', () => {
    const active = makeEntries('agencies/a-', MIN_SAFE_LOCAL_FILES);
    const retiredStations = makeEntries('stations/s-', 60);
    const retiredTrips = makeEntries('trips/t-', 40);
    const remote = {...active, ...retiredStations, ...retiredTrips};

    const plan = computeR2SyncPlan(active, remote);
    expect(plan.toUpload).toEqual([]);
    expect(plan.toDelete).toHaveLength(100);
    expect(plan.retiredDeleteCount).toBe(100);
    expect(plan.pruneBlockedReason).toBeNull();
  });

  it('still blocks pruning > 30% of active non-retired objects', () => {
    const localAgencies = makeEntries('agencies/a-', 30);
    const localLines = makeEntries('lines/l-', 20);
    const local = {...localAgencies, ...localLines};
    const remote = {
      ...local,
      ...makeEntries('feeds/f-', 20),
      ...makeEntries('ids/i-', 15),
      ...makeEntries('stations/s-', 50),
      ...makeEntries('trips/t-', 50),
    };

    const plan = computeR2SyncPlan(local, remote);
    expect(plan.retiredDeleteCount).toBe(100);
    expect(plan.toDelete).toHaveLength(135);
    expect(plan.pruneBlockedReason).toContain('> 30% safety cap');
    expect(plan.pruneBlockedReason).toContain('35/85 active R2 objects');
  });

  it('still blocks pruning when local file count is below MIN_SAFE_LOCAL_FILES even for retired prefixes', () => {
    const local = makeEntries('agencies/a-', MIN_SAFE_LOCAL_FILES - 1);
    const remote = {
      ...local,
      ...makeEntries('stations/s-', 20),
      ...makeEntries('trips/t-', 20),
    };

    const plan = computeR2SyncPlan(local, remote);
    expect(plan.retiredDeleteCount).toBe(40);
    expect(plan.toDelete).toHaveLength(40);
    expect(plan.pruneBlockedReason).toContain(
      `< ${MIN_SAFE_LOCAL_FILES} safety minimum`,
    );
  });
});
