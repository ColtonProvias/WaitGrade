import {describe, expect, it} from 'vitest';
import {runCueVetNegative} from './cue-vet-runner.js';

describe('CUE feed license validation', () => {
  it('rejects feeds missing license, with empty name, or with non-HTTP(S) license URL', () => {
    expect(
      runCueVetNegative(
        'config/feeds/missing_license.cue',
        `package feeds
feeds: "no-lic": {
  id: "no-lic"
  file: "no-lic.zip"
  name: "No License"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "No Lic Transit"
  agencyUrl: "https://example.org"
  termsUrl: "https://example.org/terms"
  licenseName: "Open Data"
  attributionText: "Data provided by No Lic Transit."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: "Rail."
    excludedSummary: "Bus."
  }
}
`,
      ),
    ).toBe(false);

    expect(
      runCueVetNegative(
        'config/feeds/bad_license_url.cue',
        `package feeds
feeds: bart: license: {
  name: "BART"
  url: "ftp://invalid.example.org/license"
}
`,
      ),
    ).toBe(false);

    expect(
      runCueVetNegative(
        'config/feeds/empty_license_name.cue',
        `package feeds
feeds: bart: license: {
  name: ""
  url: "https://example.org/license"
}
`,
      ),
    ).toBe(false);
  });
});
