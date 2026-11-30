// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBody, serializeBody } from '../../src/markdown';
import type { ReportItem } from './types';

const sample = (name: string) => readFileSync(new URL(`./samples/${name}`, import.meta.url), 'utf8');

describe('sample library answer keys', () => {
  it('expected.md is canonical Pulp Markdown (parse then serialize leaves it unchanged)', () => {
    const body = sample('expected.md');
    expect(serializeBody(parseBody(body))).toBe(body);
  });

  it('expected-report.json names every feature Pulp cannot hold yet', () => {
    const items = JSON.parse(sample('expected-report.json')) as ReportItem[];
    expect(items.map((i) => i.kind).sort()).toEqual(['comment', 'footnote', 'image', 'table', 'textBox', 'trackedChange', 'trackedChange']);
    expect(items.every((i) => i.treatment === 'degraded' || i.treatment === 'lost')).toBe(true);
  });
});
