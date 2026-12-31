import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {makeValidBuildOutputFixtures} from '../tests/verify-build-output-fixtures.js';
import {ENTITY_INDEX_MAX_BYTES} from './snapshot-caps.js';
import {verifyBuildData} from './verify-build-data.js';

const CUE_CONFIG = {
  feeds: [{id: 'caltrain'}],
  regionMeta: {'bay-area': {}},
};

function writePaddedEntityIndex(dataRoot: string, targetBytes: number): void {
  const filePath = path.join(dataRoot, 'entity-index.json');
  const raw = fs.readFileSync(filePath, 'utf8');
  const currentBytes = Buffer.byteLength(raw, 'utf8');
  if (targetBytes < currentBytes) {
    throw new Error(
      `targetBytes (${targetBytes}) is smaller than fixture entity-index.json (${currentBytes})`,
    );
  }
  fs.writeFileSync(filePath, raw + ' '.repeat(targetBytes - currentBytes));
}

function cleanupTempDirs(tempDirs: readonly string[]): void {
  for (const dir of tempDirs) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

describe('verifyBuildData entity-index.json cap', () => {
  it('accepts entity-index.json padded above the old 2 MiB cap within ENTITY_INDEX_MAX_BYTES', () => {
    // Arrange
    const tempDirs: string[] = [];
    try {
      const {workerDir, privateDataDir} =
        makeValidBuildOutputFixtures(tempDirs);
      const dataRoot = path.join(workerDir, 'assets/data/v1');
      writePaddedEntityIndex(dataRoot, 2_142_090);

      // Act
      const result = verifyBuildData(dataRoot, CUE_CONFIG, {
        privateDataRoot: privateDataDir,
      });

      // Assert
      expect(result).toEqual({feedCount: 1, lineSummaryCount: 1});
    } finally {
      cleanupTempDirs(tempDirs);
    }
  });

  it('throws when entity-index.json exceeds ENTITY_INDEX_MAX_BYTES by 1 byte', () => {
    // Arrange
    const tempDirs: string[] = [];
    try {
      const {workerDir, privateDataDir} =
        makeValidBuildOutputFixtures(tempDirs);
      const dataRoot = path.join(workerDir, 'assets/data/v1');
      writePaddedEntityIndex(dataRoot, ENTITY_INDEX_MAX_BYTES + 1);

      // Act & Assert
      expect(() =>
        verifyBuildData(dataRoot, CUE_CONFIG, {
          privateDataRoot: privateDataDir,
        }),
      ).toThrow(`entity-index.json exceeds ${ENTITY_INDEX_MAX_BYTES} byte cap`);
    } finally {
      cleanupTempDirs(tempDirs);
    }
  });
});
