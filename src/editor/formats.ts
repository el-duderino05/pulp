// SPDX-License-Identifier: MPL-2.0
// What each item type may format, and the one way to make a heading. Shared by the bar and the shortcuts.
import type { CommandProps, Editor } from '@tiptap/core';
import type { Level } from '@tiptap/extension-heading';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, type Command, type Transaction } from '@tiptap/pm/state';
import type { ItemType } from '../app/core';

export type FormatAction = 'bold' | 'italic' | 'underline' | 'strike' | 'heading' | 'bulletList' | 'orderedList' | 'taskList';

export const FORMAT_SETS: Record<ItemType, FormatAction[]> = {
  document: ['bold', 'italic', 'underline', 'strike', 'heading', 'bulletList', 'orderedList'],
  note: ['bold', 'italic', 'strike', 'heading', 'bulletList', 'orderedList', 'taskList'],
  profile: ['bold', 'italic', 'bulletList', 'orderedList'],
};

/*
 * A heading holds no line breaks, and TipTap silently drops them from whatever it converts, which joins two
 * words. Which blocks it converts is its own business (it may lift a list item first), so do not guess:
 * every break in the document sits out the conversion as a character, and is settled by where it ended up.
 */

/** Swaps each line break for one character the document does not use, and returns it. Positions do not move. */
function hideBreaks(tr: Transaction): string {
  const text = tr.doc.textContent;
  let code = 0xe000; // private use
  while (text.includes(String.fromCharCode(code))) code++;
  const stand = String.fromCharCode(code);
  const breaks: [number, PMNode][] = [];
  tr.doc.descendants((node, pos) => { if (node.type.name === 'hardBreak') breaks.push([pos, node]); });
  for (const [pos, node] of breaks) tr.replaceWith(pos, pos + 1, tr.doc.type.schema.text(stand, node.marks));
  return stand;
}

/** In a heading a stand-in becomes a single space, or nothing at either end; elsewhere it is a break again. */
function restoreBreaks(tr: Transaction, stand: string): void {
  const { schema } = tr.doc.type;
  const blocks: [number, PMNode][] = [];
  tr.doc.descendants((node, pos) => { if (node.isTextblock && node.textContent.includes(stand)) blocks.push([pos, node]); });
  const inHeading = new RegExp(`[ \\t]*${stand}[ \\t${stand}]*`, 'g');
  const elsewhere = new RegExp(stand, 'g');
  // Last first, so the positions still to be handled do not move.
  for (const [pos, block] of blocks.reverse()) {
    const heading = block.type.name === 'heading';
    const text = block.textBetween(0, block.content.size, undefined, '\n');
    for (const m of [...text.matchAll(heading ? inHeading : elsewhere)].reverse()) {
      const start = pos + 1 + m.index;
      const end = start + m[0].length;
      if (!heading) tr.replaceWith(start, end, schema.nodes.hardBreak!.create(null, null, tr.doc.nodeAt(start)!.marks));
      else if (m.index === 0 || m.index + m[0].length === text.length) tr.delete(start, end);
      else tr.insertText(' ', start, end);
    }
  }
}

/** Sets a heading (or, with `toggle`, turns one of that level back into a paragraph), as one undo step. */
export function toHeading(editor: Editor, level: Level, toggle = false): boolean {
  let stand = '';
  const chain = editor.chain().command(({ tr }) => {
    stand = hideBreaks(tr);
    return true;
  });
  return (toggle ? chain.toggleHeading({ level }) : chain.setHeading({ level }))
    .command(({ tr }) => {
      restoreBreaks(tr, stand);
      return true;
    })
    .run();
}

const countBreaks = (doc: PMNode) => {
  let n = 0;
  doc.descendants((node) => { if (node.type.name === 'hardBreak') n++; });
  return n;
};

/** Runs a join (Backspace or Delete at the edge of a block), keeping words apart when a paragraph ends up in a heading. */
export const joinKeepingBreaks = (join: Command) => () => ({ state, tr, dispatch }: CommandProps): boolean => {
  // Tried on a copy first: only a join that would drop a break is done differently.
  let drops = false;
  const copy = EditorState.create({ doc: tr.doc, selection: tr.selection });
  if (dispatch) join(copy, (tried) => { drops = countBreaks(tried.doc) < countBreaks(tr.doc); });
  if (!drops) return join(state, dispatch);
  closeHistory(tr); // swapping breaks all over the document must not tie this to an edit made just before
  const stand = hideBreaks(tr);
  const joined = join(state, dispatch);
  restoreBreaks(tr, stand);
  return joined;
};
