// SPDX-License-Identifier: MPL-2.0
import { checkDoc, normalizeDoc, parseBody, serializeBody } from '../../src/markdown';
import type { ImportResult } from './types';

/** The Pulp Markdown body of an import result: validated, normalised, then serialised. */
export function toBody(r: ImportResult): string {
  checkDoc(r.doc);
  return serializeBody(normalizeDoc(r.doc));
}

/** Each top-level block of a body, written out on its own. */
const blocksOf = (body: string): string[] => (parseBody(body).content ?? []).map((n) => serializeBody({ type: 'doc', content: [n] }));

/**
 * Compares two bodies block by block at the top level, in order (a longest-common-subsequence diff).
 * `missing` holds expected blocks the body lacks; `extra` holds body blocks the expected one lacks.
 * A block in the wrong place counts as both.
 */
export function scoreAgainst(body: string, expected: string): { missing: string[]; extra: string[] } {
  const a = blocksOf(body);
  const b = blocksOf(expected);
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const missing: string[] = [];
  const extra: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) extra.push(a[i++]);
    else missing.push(b[j++]);
  }
  extra.push(...a.slice(i));
  missing.push(...b.slice(j));
  return { missing, extra };
}
