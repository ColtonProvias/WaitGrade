import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {makeValidBuildOutputFixtures} from '../tests/verify-build-output-fixtures.js';
import {verifyBuildOutput} from './verify-build-output.js';

describe('verifyBuildOutput config loading', () => {
  it('loads config from WAITGRADE_CONFIG_JSON via loadExportedConfig without spawning cue', () => {
    const tempDirs: string[] = [];
    const prevConfigJson = process.env.WAITGRADE_CONFIG_JSON;
    try {
      const {workerDir, privateDataDir} =
        makeValidBuildOutputFixtures(tempDirs);
      const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waitgrade-cfg-'));
      tempDirs.push(cfgDir);
      const cfgPath = path.join(cfgDir, 'config.json');
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({
          feeds: [{id: 'caltrain'}],
          regionMeta: {'bay-area': {}},
        }),
      );
      process.env.WAITGRADE_CONFIG_JSON = cfgPath;

      const result = verifyBuildOutput({workerDir, privateDataDir});

      expect(result).toEqual({
        feedCount: 1,
        lineSummaryCount: 1,
      });
    } finally {
      if (prevConfigJson === undefined) {
        delete process.env.WAITGRADE_CONFIG_JSON;
      } else {
        process.env.WAITGRADE_CONFIG_JSON = prevConfigJson;
      }
      for (const dir of tempDirs) {
        fs.rmSync(dir, {recursive: true, force: true});
      }
    }
  });
});
