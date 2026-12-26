// SPDX-License-Identifier: MPL-2.0
// Keeps crates/pulp-core/tests/fixtures/agreement.json fresh: the bodies, and what is read in them, that
// crates/pulp-core/tests/reader.rs holds the Rust reader to. After a change to the format, run
// `UPDATE_AGREEMENT=1 npx vitest run src/markdown/agreement.test.ts`, then `cargo test -p pulp-core`.
import { expect, test } from 'vitest';
import fc from 'fast-check';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agreementRow } from './agreement';
import { arbDoc, arbMarkdown, FOREIGN_BLOCKS } from './arbitrary';
import { BODIES, CANONICAL_CASES, ENDED, FUSING_CASES, PROTECTED_CASES, READER_BODIES, UNCLOSED } from './cases';
import { serializeBody } from './serialize';

const FIXTURE = join(import.meta.dirname, '../../crates/pulp-core/tests/fixtures/agreement.json');
const DIR = join(import.meta.dirname, 'fixtures');

const bodies = (): string[] => [
  ...CANONICAL_CASES.map(({ md }) => md),
  ...readdirSync(DIR).filter((f) => f.endsWith('.md')).sort().map((f) => readFileSync(join(DIR, f), 'utf8')),
  ...FOREIGN_BLOCKS,
  ...PROTECTED_CASES.map(([, md]) => md),
  ...FUSING_CASES.map(([, md]) => md),
  ...Object.values(BODIES),
  ...UNCLOSED.flatMap(([open, close]) => [`${open}\n`, `${open}\n${close}\n\nTyped.\n`]),
  ...ENDED.map((md) => `${md}\n\nTyped.\n`),
  ...READER_BODIES,
  ...fc.sample(arbDoc, { seed: 1, numRuns: 1000 }).map(serializeBody),
  ...fc.sample(arbMarkdown, { seed: 1, numRuns: 500 }),
];

test('a row holds text, level, links and protected blocks', () => {
  const id = 'pulp:01ARZ3NDEKTSV4RRFFQ69G5FAV';
  expect(agreementRow(`## On [A **b**](${id})\r\n\r\n- x\\\n  [y](${id})\n\n_z_\n`)).toEqual({
    md: `## On [A **b**](${id})\n\n- x\\\n  [y](${id})\n\n_z_\n`,
    blocks: [
      { text: 'On A b', level: 2, links: [{ href: id, text: 'A b' }] },
      { text: 'x\ny', level: null, links: [{ href: id, text: 'y' }] },
      { protected: '_z_' },
    ],
  });
  expect(agreementRow('').blocks).toEqual([]);
});

test('the fixture the Rust reader is tested against is up to date', { timeout: 120_000 }, () => {
  const rows = bodies().map(agreementRow);
  if (process.env.UPDATE_AGREEMENT) {
    writeFileSync(FIXTURE, `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
  }
  expect(JSON.parse(readFileSync(FIXTURE, 'utf8'))).toEqual(rows);
});
