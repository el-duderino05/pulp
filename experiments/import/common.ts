// SPDX-License-Identifier: MPL-2.0
// Pieces both importers share: which style names mean "quote", and how text runs and marks are built.
// Straight from model, not the index: the hostile-input tests load this file in plain Node, which cannot run parse.ts.
import { PLAIN_MARKS, type PlainMarkName, type PulpMark, type PulpNode } from '../../src/markdown/model';

/** LibreOffice ("Quotations", "Quote"), Word in English ("Quote") and in Portuguese ("Citação"), and the intense variants. */
export const QUOTE_NAME = /^(quotations?|quote|intense ?quote|block ?quotation|cita[cç][aã]o)/i;

/** A mark set as bits, in PLAIN_MARKS order; the importers make no links. */
export const bit = (m: PlainMarkName): number => 1 << PLAIN_MARKS.indexOf(m);

function marksOf(bits: number): PulpMark[] | undefined {
  let b = bits;
  // The schema forbids these pairs (normalizeDoc resolves them the same way).
  if (b & bit('superscript')) b &= ~bit('subscript');
  if (b & bit('subscript')) b &= ~bit('strike');
  const marks = PLAIN_MARKS.filter((m) => b & bit(m)).map((type) => ({ type }));
  return marks.length > 0 ? marks : undefined;
}

const keyOf = (n: PulpNode): string => (n.marks ?? []).map((m) => m.type).join(',');

/** Appends a run, merging a text run into the previous one when the marks match. */
export function addRun(runs: PulpNode[], node: PulpNode): void {
  const last = runs[runs.length - 1];
  if (node.type === 'text' && last && last.type === 'text' && keyOf(last) === keyOf(node)) last.text += node.text ?? '';
  else runs.push({ ...node });
}

export function addText(runs: PulpNode[], text: string, bits: number): void {
  if (!text) return;
  const marks = marksOf(bits);
  addRun(runs, marks ? { type: 'text', text, marks } : { type: 'text', text });
}

/** Final form of a paragraph's runs: NFC, and no line breaks in a heading (the schema allows only text there). */
export function finishRuns(runs: PulpNode[], heading: boolean): PulpNode[] {
  const out: PulpNode[] = [];
  for (const r of runs) {
    if (r.type === 'hardBreak' && heading) addText(out, ' ', 0);
    else addRun(out, r);
  }
  for (const r of out) if (r.type === 'text') r.text = (r.text ?? '').normalize('NFC');
  return out;
}

export const plainOf = (nodes: PulpNode[]): string => nodes.map((n) => n.text ?? (n.content ? plainOf(n.content) : ' ')).join('');
