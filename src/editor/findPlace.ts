// SPDX-License-Identifier: MPL-2.0
import type { Node } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type Selection } from '@tiptap/pm/state';
import type { Place } from '../app/core';
import { rawBlockTexts } from '../markdown';

/** The text as a save writes it, letter for letter: a heading's line breaks are spaces, any other block loses those at its end. */
const textOf = (node: Node) => {
  const text = node.textBetween(0, node.content.size, undefined, () => '\n');
  return node.type.name === 'heading' ? text.replace(/\n/g, ' ') : text.replace(/\n+$/, '');
};

/** Where `at`, counted in the composed text, is in `text`: after all of a letter, never inside it. */
function offsetIn(text: string, at: number): number {
  if (text === text.normalize('NFC')) return Math.min(at, text.length);
  let i = text.length;
  while (i > 0 && text.slice(0, i).normalize('NFC').length > at) i--;
  return i;
}

const wordsOf = (text: string) => text.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/**
 * Where a search result or link is in the text on screen; null when that text is no longer there. Equal blocks are
 * counted as the index counts them, so also those inside protected blocks, which can only be selected whole.
 *
 * shortcut: a protected block is read on its own. A block of link definitions is not counted, and `See [foo][1] now`,
 * whose definition is in another block, is not counted as "See foo now". It matters only when another block has the
 * same text; read the whole body at once if that ever shows.
 */
export function findPlace(doc: Node, place: Place): Selection | null {
  const wanted = place.block.normalize('NFC');
  const equal: { pos: number; node: Node }[] = [];
  const raw: { pos: number; node: Node }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'rawBlock') {
      raw.push({ pos, node });
      for (const text of rawBlockTexts(node.attrs.markdown as string)) if (text === wanted) equal.push({ pos, node });
    } else if (node.isTextblock && textOf(node).normalize('NFC') === wanted) equal.push({ pos, node });
    return !node.isTextblock;
  });

  const hit = equal[place.nth] ?? equal[equal.length - 1];
  if (hit?.node.isTextblock) {
    const text = textOf(hit.node);
    const at = (offset: number) => hit.pos + 1 + offsetIn(text, offset);
    return TextSelection.create(doc, at(place.start), at(place.end));
  }
  if (hit) return NodeSelection.create(doc, hit.pos);

  const words = wordsOf(wanted);
  const holds = ({ node }: { node: Node }) => {
    const has = new Set(wordsOf(node.attrs.markdown as string));
    return words.every((word) => has.has(word));
  };
  const holder = words.length > 0 ? raw.find(holds) : undefined;
  return holder ? NodeSelection.create(doc, holder.pos) : null;
}
