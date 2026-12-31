import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {GEO_STOPS_MAX_BYTES} from './snapshot-caps.js';
import {verifyGeoData, type DataCtx} from './verify-build-data-checks.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  }
});

function createGeoFixture(stopsTargetBytes: number): DataCtx {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-geo-cap-'));
  tempDirs.push(root);
  const geoDir = path.join(root, 'geo');
  fs.mkdirSync(geoDir, {recursive: true});

  const geoIndex = {
    regions: {
      france: {
        stopsFile: 'geo/france.stops.json',
        stopCount: 1,
        placesFile: 'geo/france.places.json',
      },
    },
  };
  const places = {
    region: 'france',
    places: [{key: 'paris', lat: 48.8566, lon: 2.3522}],
  };
  const baseStops = JSON.stringify({
    region: 'france',
    stops: [{slug: 'paris-nord', lat: 48.8809, lon: 2.3553}],
  });
  const padBytes = Math.max(0, stopsTargetBytes - Buffer.byteLength(baseStops));
  const stops = baseStops + ' '.repeat(padBytes);

  fs.writeFileSync(path.join(geoDir, 'index.json'), JSON.stringify(geoIndex));
  fs.writeFileSync(
    path.join(geoDir, 'france.places.json'),
    JSON.stringify(places),
  );
  fs.writeFileSync(path.join(geoDir, 'france.stops.json'), stops);

  return {
    root,
    privateRoot: root,
    files: {
      'geo/index.json': {},
      'geo/france.places.json': {},
      'geo/france.stops.json': {},
    },
  };
}

describe('verifyGeoData', () => {
  it('accepts a regional stops shard above 4 MiB and within GEO_STOPS_MAX_BYTES', () => {
    // Arrange
    const ctx = createGeoFixture(4_550_801);

    // Act & Assert
    expect(() => verifyGeoData(ctx)).not.toThrow();
  });

  it('rejects a regional stops shard exceeding GEO_STOPS_MAX_BYTES', () => {
    // Arrange
    const ctx = createGeoFixture(GEO_STOPS_MAX_BYTES + 1);

    // Act & Assert
    expect(() => verifyGeoData(ctx)).toThrow(
      new RegExp(`geo stops file exceeds ${GEO_STOPS_MAX_BYTES} byte cap`),
    );
  });
});
