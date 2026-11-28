// SPDX-License-Identifier: MPL-2.0
import type { PulpDoc, PulpNode } from '../markdown/model';
import { t } from '../i18n/en';

const segmenter = new Intl.Segmenter('en', { granularity: 'word' });

const words = (s: string) => { let n = 0; for (const g of segmenter.segment(s)) if (g.isWordLike) n++; return n; };
const isInline = (n: PulpNode) => n.type === 'text' || n.type === 'hardBreak';
const inline = (n: PulpNode): string => (n.type === 'text' ? n.text ?? '' : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(inline).join(''));

function count(node: PulpNode): number {
  if (node.type === 'rawBlock') return 0; // protected text isn't the writer's prose
  const kids = node.content ?? [];
  // A block's text is joined first, so a word split by formatting counts once.
  return kids.some(isInline) ? words(inline(node)) : kids.reduce((sum, k) => sum + count(k), 0);
}

export const countWords = (doc: PulpDoc): number => count(doc);

export const wordsLabel = (n: number): string => (n === 1 ? t('editor.word') : t('editor.words', { n: n.toLocaleString('en') }));
