import {buildStationBoardCsv} from '../core/export.js';
import type {StationDestinationRow, StationHubSnapshot} from '../core/types.js';
import {triggerFileDownload} from './file-download.js';

/** Triggers a browser CSV download for the currently visible station destination rows. */
export function downloadStationCsv(
  station: StationHubSnapshot,
  rows: readonly StationDestinationRow[],
): void {
  triggerFileDownload(
    buildStationBoardCsv(station, rows, station.slug),
    `waitgrade-${station.slug}-destinations.csv`,
    'text/csv;charset=utf-8',
  );
}
