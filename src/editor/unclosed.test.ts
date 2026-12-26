// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
// Typing after a block from another app that was never closed (1b spec §3.6).
import { Editor, type Content } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { Selection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import type { PulpDoc } from '../markdown/model';
import { pulpExtensions } from './extensions';
import { ProfileSections, pruneEmptySections } from './sections';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ''; });

describe.each(['document', 'note', 'profile'] as const)('in a %s', (type) => {
  const open = (body: string) => {
    const ed = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [...pulpExtensions(() => type), ...(type === 'profile' ? [ProfileSections] : [])],
      content: parseBody(body) as Content,
    });
    editors.push(ed);
    return ed;
  };
  const saved = (ed: Editor) => {
    const body = normalizeDoc(ed.getJSON() as PulpDoc);
    return serializeBody(type === 'profile' ? pruneEmptySections(body) : body);
  };
  const write = (ed: Editor, text: string) => {
    const { doc, tr } = ed.state;
    const end = doc.lastChild!.type.name === 'rawBlock' ? new GapCursor(doc.resolve(doc.content.size)) : Selection.atEnd(doc);
    ed.view.dispatch(tr.setSelection(end).insertText(text));
  };

  it.each([['```\nfoo', '```'], ['<!--\nfoo', '-->']])('typing after %j closes it; undoing leaves the file as it was', (block, close) => {
    const file = `## A\n\n${block}\n`;
    const ed = open(file);
    expect(saved(ed)).toBe(file);
    write(ed, 'Typed.');
    const after = `## A\n\n${block}\n${close}\n\nTyped.\n`;
    expect(saved(ed)).toBe(after);
    expect(saved(ed)).toBe(after); // a second save adds nothing
    ed.commands.undo();
    expect(saved(ed)).toBe(file);
    ed.commands.redo();
    expect(saved(ed)).toBe(after);

    const again = open(after);
    expect(again.state.doc.lastChild!.type.name).toBe('paragraph');
    write(again, ' More.');
    expect(saved(again)).toBe(`## A\n\n${block}\n${close}\n\nTyped. More.\n`);
  });

  it('typing above it leaves it open', () => {
    const ed = open('Hello\n\n```\nfoo\n');
    ed.view.dispatch(ed.state.tr.insertText('Oh. ', 1));
    expect(saved(ed)).toBe('Oh. Hello\n\n```\nfoo\n');
  });
});
