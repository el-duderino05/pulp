// SPDX-License-Identifier: MPL-2.0
import { Extension, findParentNode, Mark, Node, type Editor, type Extensions, type KeyboardShortcutCommand } from '@tiptap/core';
import { Blockquote } from '@tiptap/extension-blockquote';
import { Bold } from '@tiptap/extension-bold';
import { Document } from '@tiptap/extension-document';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Heading } from '@tiptap/extension-heading';
import { Italic } from '@tiptap/extension-italic';
import { BulletList, ListItem, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Strike } from '@tiptap/extension-strike';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { Text } from '@tiptap/extension-text';
import { Underline } from '@tiptap/extension-underline';
import { joinBackward, joinForward } from '@tiptap/pm/commands';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { NodeSelection, Plugin, Selection } from '@tiptap/pm/state';
import { Gapcursor, UndoRedo } from '@tiptap/extensions';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { ItemType } from '../app/core';
import { t } from '../i18n/en';
import { FORMAT_SETS, joinKeepingBreaks, toHeading, type FormatAction } from './formats';
import { LinkMark } from './links';
import { RawBlockView } from './RawBlockView';

// Pulp has no input rules, paste rules or paste plugins: Markdown syntax typed or pasted stays text.
const noRules = { addInputRules: () => [], addPasteRules: () => [] };
const noShortcuts = { ...noRules, addKeyboardShortcuts: () => ({}) };

export const SmallCaps = Mark.create({
  name: 'smallCaps',
  parseHTML: () => [{ tag: 'span[data-small-caps]' }],
  renderHTML: () => ['span', { 'data-small-caps': '', style: 'font-variant: small-caps' }, 0],
});

export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: () => ({ markdown: { default: '' } }),
  parseHTML: () => [{ tag: 'pre[data-raw-block]' }],
  renderHTML: ({ node }) => ['pre', { 'data-raw-block': '' }, node.attrs.markdown as string],
  addNodeView: () => ReactNodeViewRenderer(RawBlockView),
  // Typing over a selected protected block would replace it; refuse that.
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        handleTextInput: ({ state }) => state.selection instanceof NodeSelection && state.selection.node.type.name === 'rawBlock',
      },
    }),
  ],
});

const PulpHeading = Heading.extend({
  content: 'text*',
  marks: '_',
  ...noRules,
  // Every Backspace and Delete key runs these two, on every system.
  addCommands() {
    return { ...this.parent?.(), joinBackward: joinKeepingBreaks(joinBackward), joinForward: joinKeepingBreaks(joinForward) };
  },
  addKeyboardShortcuts() {
    return Object.fromEntries(
      ([1, 2, 3, 4, 5, 6] as const).map((level) => [`Mod-${level}`, () => toHeading(this.editor, level)]),
    );
  },
}).configure({ levels: [1, 2, 3, 4, 5, 6] });

const PulpParagraph = Paragraph.extend({
  ...noRules,
  addKeyboardShortcuts() {
    return { 'Mod-0': () => this.editor.commands.setParagraph() };
  },
});

const itemContent = 'paragraph (paragraph | bulletList | orderedList | taskList)*';
const itemAtCursor = findParentNode((n) => n.type.name === 'listItem' || n.type.name === 'taskItem');
const taskAtCursor = findParentNode((n) => n.type.name === 'taskItem');

/**
 * An item's own Enter / Tab / Shift-Tab, only when the innermost item at the cursor is of its kind.
 * Otherwise Shift-Tab in a checklist inside a bullet would move the bullet, not the task.
 */
function innermostOnly(editor: Editor, name: string, keys: Record<string, KeyboardShortcutCommand> = {}): Record<string, KeyboardShortcutCommand> {
  return Object.fromEntries(
    Object.entries(keys).map(([key, run]) => [
      key,
      (props: Parameters<KeyboardShortcutCommand>[0]) => itemAtCursor(editor.state.selection)?.node.type.name === name && run(props),
    ]),
  );
}

const PulpTaskItem = TaskItem.extend({
  content: itemContent,
  ...noRules,
  addKeyboardShortcuts() {
    return innermostOnly(this.editor, this.name, this.parent?.());
  },
}).configure({
  nested: true,
  a11y: {
    checkboxLabel: (node, checked) => {
      const state = t(checked ? 'checklist.done' : 'checklist.notDone');
      const text = node.firstChild?.textContent;
      return text ? `${state}: ${text}` : state;
    },
  },
});

/** A box that cannot be ticked is no control: not a Tab stop, and read out as unavailable. */
const LockedBoxes = Extension.create({
  name: 'lockedBoxes',
  addProseMirrorPlugins: () => [new Plugin({
    view: (view) => {
      let locked = false;
      const update = () => {
        if (view.editable && !locked) return; // not with every letter typed
        locked = !view.editable;
        view.dom.querySelectorAll<HTMLInputElement>('li > label > input').forEach((box) => { box.disabled = locked; });
      };
      update();
      return { update };
    },
  })],
});

/** Mod-Enter ticks the task item at the cursor. Its priority puts it before HardBreak's Mod-Enter. */
const ChecklistKeys = Extension.create({
  name: 'checklistKeys',
  priority: 101,
  addKeyboardShortcuts() {
    return {
      'Mod-Enter': () =>
        this.editor.commands.command(({ tr }) => {
          const task = taskAtCursor(tr.selection);
          if (!task) return false;
          tr.setNodeAttribute(task.pos, 'checked', !task.node.attrs.checked);
          return true;
        }),
    };
  },
});

/** Every formatting shortcut there is. `heading` includes Mod-0: it would undo a profile's section heading. */
const FORMAT_KEYS: Record<FormatAction, string[]> = {
  bold: ['Mod-b', 'Mod-B'],
  italic: ['Mod-i', 'Mod-I'],
  underline: ['Mod-u', 'Mod-U'],
  strike: ['Mod-Shift-x'],
  heading: ['Mod-0', 'Mod-1', 'Mod-2', 'Mod-3', 'Mod-4', 'Mod-5', 'Mod-6'],
  bulletList: ['Mod-Shift-8'],
  orderedList: ['Mod-Shift-7'],
  taskList: ['Mod-Shift-9'],
};

/**
 * Runs before every other shortcut. One the item's type does not have is used up here, so that neither
 * the editor nor the browser's own contenteditable formatting acts on it. The schema stays the same.
 */
const formatGate = (itemType: () => ItemType) =>
  Extension.create({
    name: 'formatGate',
    priority: 1001, // above Paragraph's 1000, which would otherwise take Mod-0
    addKeyboardShortcuts: () =>
      Object.fromEntries(
        Object.entries(FORMAT_KEYS).flatMap(([action, keys]) =>
          keys.map((key) => [key, () => !FORMAT_SETS[itemType()].includes(action as FormatAction)]),
        ),
      ),
  });

/** Puts the cursor at the end of the document, after a final protected block if there is one. */
export function cursorAtEnd(ed: Editor): void {
  const { doc } = ed.state;
  const sel = doc.lastChild?.type.name === 'rawBlock' ? new GapCursor(doc.resolve(doc.content.size)) : Selection.atEnd(doc);
  ed.view.dispatch(ed.state.tr.setSelection(sel));
}

// Order here is the mark rank order and must equal MARK_ORDER.
export function pulpExtensions(itemType: () => ItemType = () => 'document'): Extensions {
  return [
    formatGate(itemType),
    Document,
    PulpParagraph,
    Text,
    PulpHeading,
    Blockquote.extend({ content: 'paragraph+', ...noShortcuts }),
    // The `list` group is how toggleList finds the list it is in, to turn it off or convert it.
    // Their own shortcuts are Mod-Shift-8, -7 and -9.
    BulletList.extend({ group: 'block list', ...noRules, addProseMirrorPlugins: () => [] }),
    OrderedList.extend({
      group: 'block list',
      ...noRules,
      addProseMirrorPlugins: () => [],
      addAttributes: () => ({ start: { default: 1 } }),
    }),
    TaskList.extend({ group: 'block list', ...noRules }),
    // List items keep their Enter / Tab / Shift-Tab handling.
    ListItem.extend({
      content: itemContent,
      ...noRules,
      addKeyboardShortcuts() {
        return innermostOnly(this.editor, this.name, this.parent?.());
      },
    }),
    PulpTaskItem,
    LockedBoxes,
    ChecklistKeys,
    HardBreak.extend(noRules),
    RawBlock,
    Bold.extend(noRules),
    Italic.extend(noRules),
    Strike.extend({
      excludes: 'subscript strike',
      ...noRules,
      addKeyboardShortcuts() {
        return { 'Mod-Shift-x': () => this.editor.commands.toggleStrike() };
      },
    }),
    Underline.extend(noRules),
    SmallCaps,
    LinkMark,
    Subscript.extend({ excludes: 'superscript strike subscript', ...noShortcuts }),
    Superscript.extend({ excludes: 'subscript superscript', ...noShortcuts }),
    UndoRedo,
    Gapcursor, // a cursor before or after a protected block, so text can be added there
  ];
}
