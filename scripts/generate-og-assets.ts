import {writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {renderDefaultOgPng} from '../src/design-system/og-png.js';

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, '../public/brand/og-default.png');

const png = renderDefaultOgPng();
writeFileSync(outPath, png);
console.log(`Generated ${outPath} (${png.byteLength} bytes)`);
