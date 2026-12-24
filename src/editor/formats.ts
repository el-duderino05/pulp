// SPDX-License-Identifier: MPL-2.0
// What each item type may format, and the one way to make a heading. Shared by the bar and the shortcuts.
import type { Editor } from '@tiptap/core';
import type { Level } from '@tiptap/extension-heading';
import type { Transaction } from '@tiptap/pm/state';
import type { ItemType } from '../app/core';

export type FormatAction = 'bold' | 'italic' | 'underline' | 'strike' | 'heading' | 'bulletList' | 'orderedList' | 'taskList';

export const FORMAT_SETS: Record<ItemType, FormatAction[]> = {
  document: ['bold', 'italic', 'underline', 'strike', 'heading', 'bulletList', 'orderedList'],
  note: ['bold', 'italic', 'strike', 'heading', 'bulletList', 'orderedList', 'taskList'],
  profile: ['bold', 'italic', 'bulletList', 'orderedList'],
};

/** The selected textblocks that can be a heading where they are: not one in a list item or a quote. */
function headingBlocks(tr: Transaction): number[] {
  const { from, to } = tr.selection;
  const heading = tr.doc.type.schema.nodes.heading!;
  const blocks: number[] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const $pos = tr.doc.resolve(pos);
    if ($pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, heading)) blocks.push(pos);
    return false;
  });
  return blocks;
}

/** A heading holds no line breaks, and dropping one would join two words: each becomes a single space. */
function breaksToSpaces(tr: Transaction, blocks: number[]): void {
  // Last first, so the positions still to be handled do not move.
  for (const pos of [...blocks].reverse()) {
    const block = tr.doc.nodeAt(pos)!;
    const text = block.textBetween(0, block.content.size, undefined, '\n');
    for (const m of [...text.matchAll(/[ \t]*\n[ \t\n]*/g)].reverse()) {
      const start = pos + 1 + m.index;
      const end = start + m[0].length;
      if (m.index === 0 || m.index + m[0].length === text.length) tr.delete(start, end);
      else tr.insertText(' ', start, end);
    }
  }
}

/** Sets a heading (or, with `toggle`, turns one of that level back into a paragraph), as one undo step. */
export function toHeading(editor: Editor, level: Level, toggle = false): boolean {
  const chain = editor.chain().command(({ tr, commands }) => {
    // As setNode does: when nothing here can be a heading, lift it all out of its lists and quotes first.
    if (!headingBlocks(tr).length) commands.clearNodes();
    breaksToSpaces(tr, headingBlocks(tr));
    return true;
  });
  return (toggle ? chain.toggleHeading({ level }) : chain.setHeading({ level })).run();
}
