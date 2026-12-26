// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemType } from '../app/core';
import { expectDesignRules } from '../test/designRules';
import Editor from './Editor';
import { place } from './FormatBar';

afterEach(() => { cleanup(); clearMocks(); });

async function mount(itemType: ItemType | undefined, body = 'Buy rope') {
  mockIPC(() => null);
  let editor!: TiptapEditor;
  const { container } = render(
    <Editor project="p1" id="d1" links={{ find: () => null, show: () => {}, openWeb: () => {} }} doc={{ title: 'T', body, itemType }} onState={() => {}} onEdited={() => {}} onWords={() => {}} onRename={async () => {}} onReady={(e) => { editor = e; }} />,
  );
  await waitFor(() => expect(editor).toBeDefined());
  return { editor, container };
}
const select = (e: TiptapEditor, from = 1, to = 4) => act(() => { e.view.focus(); e.commands.setTextSelection({ from, to }); });
const names = () => within(screen.getByRole('toolbar', { name: 'Formatting' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const button = (name: string) => screen.getByRole('button', { name });

describe('the floating formatting bar', () => {
  it('shows the note set over a selection', async () => {
    const { editor, container } = await mount('note');
    select(editor);
    expect(names()).toEqual(['Bold', 'Italic', 'Strikethrough', 'Heading', 'Bulleted list', 'Numbered list', 'Checklist']);
    expect(button('Checklist').title).toBe('Checklist (Ctrl+Shift+9)');
    expectDesignRules(container);
  });

  it('profile set has no heading or checklist', async () => {
    const { editor } = await mount('profile');
    select(editor);
    expect(names()).toEqual(['Bold', 'Italic', 'Bulleted list', 'Numbered list']);
  });

  it('an item with no type gets the document set', async () => {
    const { editor } = await mount(undefined);
    select(editor);
    expect(names()).toEqual(['Bold', 'Italic', 'Underline', 'Strikethrough', 'Heading', 'Bulleted list', 'Numbered list']);
  });

  it('hidden without a selection', async () => {
    const { editor } = await mount('note');
    act(() => { editor.view.focus(); });
    expect(screen.queryByRole('toolbar')).toBeNull();
    select(editor);
    act(() => { editor.commands.setTextSelection(2); });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('stays out of the way while the mouse is selecting, so a drag upward cannot run into it', async () => {
    const { editor } = await mount('note');
    select(editor);
    act(() => { fireEvent.mouseDown(editor.view.dom); });
    select(editor, 1, 6);
    expect(screen.queryByRole('toolbar')).toBeNull();
    act(() => { fireEvent.mouseUp(editor.view.dom); });
    expect(screen.getByRole('toolbar')).toBeDefined();
    act(() => { fireEvent.mouseDown(editor.view.dom); });
    act(() => { fireEvent.dragEnd(editor.view.dom); }); // dragging the selected text ends with no mouseup
    select(editor); // jsdom presses have no coordinates, so put the selection back
    expect(screen.getByRole('toolbar')).toBeDefined();
    act(() => { fireEvent.mouseDown(editor.view.dom, { button: 2 }); }); // the context menu swallows its mouseup
    select(editor);
    expect(screen.getByRole('toolbar')).toBeDefined();
  });

  it('hidden when the editor loses focus, and while it is locked', async () => {
    const { editor } = await mount('note');
    select(editor);
    act(() => { editor.view.dom.blur(); });
    await waitFor(() => expect(screen.queryByRole('toolbar')).toBeNull());
    select(editor);
    act(() => { editor.setEditable(false); });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('a mark button toggles the mark, shows it pressed, and a mouse press keeps the selection', async () => {
    const { editor } = await mount('note');
    select(editor);
    expect(button('Bold').getAttribute('aria-pressed')).toBe('false');
    expect(fireEvent.mouseDown(button('Bold'))).toBe(false); // default prevented: the text keeps focus
    expect(fireEvent.mouseDown(screen.getByRole('toolbar'))).toBe(false);
    act(() => { button('Bold').click(); });
    expect(editor.isActive('bold')).toBe(true);
    expect(button('Bold').getAttribute('aria-pressed')).toBe('true');
    expect(editor.state.selection).toMatchObject({ from: 1, to: 4 });
    expect(button('Checklist').hasAttribute('aria-pressed')).toBe(false);
  });

  it('heading toggles level 2', async () => {
    const { editor } = await mount('note');
    select(editor);
    act(() => { button('Heading').click(); });
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } });
    act(() => { button('Heading').click(); });
    expect(editor.getJSON().content?.[0]?.type).toBe('paragraph');
  });

  it('the heading button keeps the words on either side of a line break apart', async () => {
    const { editor } = await mount('note', 'One\\\ntwo');
    select(editor);
    act(() => { button('Heading').click(); });
    expect(editor.state.doc.firstChild?.textContent).toBe('One two');
  });

  it("the editor's shortcuts follow the item it shows, also when the writer switches items", async () => {
    mockIPC(() => null);
    let editor!: TiptapEditor;
    const view = (itemType: ItemType | undefined) => (
      <Editor project="p1" id="d1" links={{ find: () => null, show: () => {}, openWeb: () => {} }} doc={{ title: 'T', body: 'Buy rope', itemType }} onState={() => {}} onEdited={() => {}} onWords={() => {}} onRename={async () => {}} onReady={(e) => { editor = e; }} />
    );
    const { rerender } = render(view('profile'));
    await waitFor(() => expect(editor).toBeDefined());
    const underline = () => {
      select(editor);
      act(() => { fireEvent.keyDown(editor.view.dom, { key: 'u', keyCode: 85, ctrlKey: true }); });
      return editor.isActive('underline');
    };
    expect(underline()).toBe(false);
    rerender(view(undefined)); // no type: a document
    expect(underline()).toBe(true);
  });

  it('checklist button turns the paragraph into a task item', async () => {
    const { editor } = await mount('note');
    select(editor);
    act(() => { button('Checklist').click(); });
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'taskList', content: [{ type: 'taskItem' }] });
  });

  it('Alt+F10 focuses the first button and Escape returns to the text', async () => {
    const { editor } = await mount('note');
    select(editor);
    act(() => { fireEvent.keyDown(editor.view.dom, { key: 'F10', keyCode: 121, altKey: true }); });
    expect(document.activeElement).toBe(button('Bold'));
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' }); });
    expect(document.activeElement).toBe(button('Italic'));
    expect(button('Italic').tabIndex).toBe(0);
    expect(button('Bold').tabIndex).toBe(-1);
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' }); });
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' }); });
    expect(document.activeElement).toBe(button('Checklist'));
    let notCancelled = true;
    act(() => { notCancelled = fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(notCancelled).toBe(false); // so the tree drawer does not also close
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection).toMatchObject({ from: 1, to: 4 });
  });
});

describe('where the bar goes', () => {
  const bar = { width: 200, height: 42 };
  const sheet = { top: 100, left: 50, width: 600 };
  const line = (top: number, left: number) => ({ top, left, bottom: top + 28 });

  it('sits 8px above the start of the selection', () => {
    expect(place(line(300, 150), line(300, 250), sheet, bar, 0)).toEqual({ top: 150, left: 100 });
  });
  it('stays inside the sheet at the right edge', () => {
    expect(place(line(300, 620), line(300, 640), sheet, bar, 0).left).toBe(400);
  });
  it('tightens the gap near the top while it still clears the line', () => {
    expect(place(line(145, 150), line(145, 250), sheet, bar, 0).top).toBe(0);
  });
  it('goes below the selection when there is no room above it', () => {
    expect(place(line(120, 150), line(148, 250), sheet, bar, 0).top).toBe(84);
  });
  it('counts the part of the sheet scrolled out of view as no room', () => {
    expect(place(line(300, 150), line(300, 250), sheet, bar, 180).top).toBe(236);
  });
  it('told where the room below ends, goes below, and above only when it does not fit there', () => {
    const below = 300 + 28 - sheet.top + 8;
    expect(place(line(300, 150), line(300, 250), sheet, bar, 0, below + bar.height).top).toBe(below);
    expect(place(line(300, 150), line(300, 250), sheet, bar, 0, below + bar.height - 1).top).toBe(150);
    expect(place(line(300, 150), line(300, 250), sheet, bar, 180, below).top).toBe(below); // room on neither side
  });
});
