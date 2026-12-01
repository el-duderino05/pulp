// @vitest-environment jsdom
// SPDX-License-Identifier: MPL-2.0
// On-demand scoring of the real Word and LibreOffice samples. Run by hand, never in CI:
//   $env:PULP_ONDEMAND='1'; npx vitest run experiments/import/quality.ondemand.test.ts
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseBody, serializeBody } from '../../src/markdown';
import { importOdt } from './odt';
import { importRtf } from './rtf';
import { scoreAgainst, toBody } from './score';
import type { ReportItem } from './types';

const run = test.runIf(process.env.PULP_ONDEMAND === '1');
const file = (name: string) => join(process.cwd(), 'experiments/import/samples', name);
const expectedMd = readFileSync(file('expected.md'), 'utf8');
const expectedReport = JSON.parse(readFileSync(file('expected-report.json'), 'utf8')) as ReportItem[];
const asSet = (items: ReportItem[]) => items.map((i) => JSON.stringify([i.kind, i.detail, i.treatment])).sort();
const NON_ENGLISH = [
  'Olá, ça va — “aspas inteligentes”, ‘simples’, ação, corações, über.',
  'Greek: Γειά σου Κόσμε. Chinese: 你好，世界。 Arabic: مرحبا بالعالم.',
];
const importers = { odt: importOdt, rtf: importRtf } as const;

describe('import quality on the real samples', () => {
  for (const name of ['word.odt', 'lo.odt', 'word.rtf', 'lo.rtf']) {
    run(name, () => {
      const r = importers[name.endsWith('odt') ? 'odt' : 'rtf'](new Uint8Array(readFileSync(file(name))));
      const body = toBody(r);
      const score = scoreAgainst(body, expectedMd);
      const missingItems = asSet(expectedReport).filter((x) => !asSet(r.report).includes(x));
      const extraItems = asSet(r.report).filter((x) => !asSet(expectedReport).includes(x));
      console.log(`[${name}] ${JSON.stringify({ missing: score.missing, extra: score.extra, reportMissing: missingItems, reportExtra: extraItems, nonEnglish: NON_ENGLISH.map((l) => body.normalize('NFC').includes(l.normalize('NFC'))) })}`);
      expect(serializeBody(parseBody(body))).toBe(body); // round trip
    });
  }

  for (const name of ['long-word.odt', 'long-lo.odt', 'long-word.rtf', 'long-lo.rtf']) {
    run(`${name} timing`, () => {
      if (!existsSync(file(name))) throw new Error(`${name} missing: run make-samples.ps1 -Long first`);
      const bytes = new Uint8Array(readFileSync(file(name)));
      const t0 = performance.now();
      const r = importers[name.endsWith('odt') ? 'odt' : 'rtf'](bytes);
      const ms = performance.now() - t0;
      const body = toBody(r);
      const words = body.split(/\s+/).filter(Boolean).length;
      console.log(`[${name}] ${JSON.stringify({ importMs: Math.round(ms), withBodyMs: Math.round(performance.now() - t0), bodyWords: words, reportItems: r.report.length })}`);
    });
  }
});
