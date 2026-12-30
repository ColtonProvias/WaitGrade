// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {StationDestinationRow, StationHubSnapshot} from '../core/types.js';
import {downloadStationCsv} from './station-csv-download.js';

const STATION: StationHubSnapshot = {
  code: 'EMBR',
  slug: 'ussfo-embr',
  name: 'Embarcadero',
  city: 'San Francisco',
  citySlug: 'san-francisco',
  location: 'San Francisco, CA',
  services: [{slug: 'bart', name: 'BART', mode: 'METRO'}],
  sampleDates: {BART: '2026-12-09'},
  bestByTier: {
    Urban: null,
    Regional: null,
    'Inter-City': null,
    'Long-Distance': null,
  },
  destinations: [],
};

const ROWS: StationDestinationRow[] = [
  {
    destSlug: 'usoak-12th',
    destName: '12th St Oakland',
    distanceKm: 13.5,
    tier: 'Urban',
    durMin: 11,
    operator: 'BART',
    operatorSlug: 'bart',
    mode: 'METRO',
    wdGrade: 'A',
    wdHEff: 3.5,
    weGrade: 'B',
    weHEff: 6.0,
    wdCount: 200,
    weCount: 150,
    isPartWeek: false,
  },
];

describe('downloadStationCsv', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('creates a CSV blob download with station filename and revokes the object URL', () => {
    // Arrange
    vi.useFakeTimers();
    let capturedBlob: Blob | null = null;
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((blob) => {
        capturedBlob = blob as Blob;
        return 'blob:station-csv';
      });
    const revokeObjectURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const appendSpy = vi.spyOn(document.body, 'appendChild');

    // Act
    downloadStationCsv(STATION, ROWS);
    const anchor = appendSpy.mock.calls[0]?.[0] as HTMLAnchorElement;
    vi.advanceTimersByTime(1000);

    // Assert
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(capturedBlob).not.toBeNull();
    expect(anchor.download).toBe('waitgrade-ussfo-embr-destinations.csv');
    expect(anchor.href).toBe('blob:station-csv');
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:station-csv');
  });
});
