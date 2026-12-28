// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import Project from '../screens/Project';
import type { OpenedProject, TreeNode } from '../app/core';
import { normalizeDoc, serializeBody } from '../markdown';
import { noLinks } from '../test/noLinks';
import Editor, { type EditorHandle } from './Editor';
import { pruneEmptySections } from './sections';

// Project listens for window close; there is no window here.
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {}, destroy: async () => {} }) }));

const notTitle = { name: (n: string) => n !== 'Title' }; // the sheet's title is a textbox too
const bodyBox = () => screen.getByRole('textbox', notTitle);
afterEach(() => { cleanup(); clearMocks(); vi.useRealTimers(); });

type Call = { cmd: string; args: any };
function mock(over: Record<string, (args: any) => unknown> = {}) {
  const calls: Call[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd in over) return over[cmd](args);
    if (cmd === 'project_tree') return tree();
    if (cmd === 'read_document') return { title: `Title ${(args as any).id}`, body: `Body of ${(args as any).id}` };
    return null;
  });
  return calls;
}
const d = (id: string, title: string): TreeNode => ({ id, title, kind: 'document', children: [] });
const tree = (): TreeNode[] => [{ id: 'f1', title: 'Manuscript', kind: 'folder', children: [d('d1', 'Chapter 1'), d('d2', 'Chapter 2')] }];
const noReport = { found: [], missing: [], duplicates: [], copies: [], conflicts: [], recreated: [] };
const opened: OpenedProject = { id: 'p1', name: 'P', path: '/p', sync: null, tree: tree(), report: noReport, firstDocument: 'd1' };
const sent = (calls: Call[], cmd: string) => calls.filter((c) => c.cmd === cmd);

function mountEditor(body = 'Hello') {
  const calls = mock();
  let ed!: TiptapEditor;
  render(<Editor project="p1" id="d1" links={noLinks} doc={{ title: 'Chapter 1', body }} onState={() => {}} onEdited={() => {}} onWords={() => {}} onRename={async () => {}} onReady={(e) => { ed = e; }} />);
  return { calls, ed: () => ed };
}

it('shows the body as editable text', async () => {
  mock();
  render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  expect(within(box).getByText('Body of d1')).toBeTruthy();
  expect(box.getAttribute('aria-multiline')).toBe('true');
  expect(box.getAttribute('aria-label')).toBe('Title d1');
});

it('opening and closing without typing makes no save call', async () => {
  const calls = mock();
  const user = userEvent.setup();
  const { unmount } = render(<Project opened={opened} onBack={vi.fn()} />);
  await screen.findByText('Body of d1');
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await screen.findByText('Body of d2');
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 1' }));
  await screen.findByText('Body of d1');
  unmount();
  expect(sent(calls, 'save_document')).toEqual([]);
});

it('typing saves after 2 s with the canonical body', async () => {
  const { calls, ed } = mountEditor();
  await waitFor(() => expect(ed()).toBeTruthy());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  act(() => { ed().commands.insertContentAt(ed().state.doc.content.size - 1, 'Hi'); });
  await act(async () => { vi.advanceTimersByTime(1900); });
  expect(sent(calls, 'save_document')).toEqual([]);
  await act(async () => { vi.advanceTimersByTime(200); });
  const saves = sent(calls, 'save_document');
  expect(saves).toHaveLength(1);
  expect(saves[0].args).toEqual({ project: 'p1', id: 'd1', body: serializeBody(normalizeDoc(ed().getJSON() as any)) });
  expect(saves[0].args.body).toContain('Hi');
});

it('switching documents flushes first', async () => {
  const order: string[] = [];
  const calls = mock({
    save_document: () => { order.push('save'); },
    read_document: (a) => { order.push(`read ${a.id}`); return { title: `Title ${a.id}`, body: `Body of ${a.id}` }; },
  });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  await user.click(box);
  await user.keyboard('x');
  order.length = 0;
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await screen.findByText('Body of d2');
  expect(order).toEqual(['save', 'read d2']);
  expect(sent(calls, 'save_document')[0].args.id).toBe('d1');
});

it('a failed flush on switch keeps the document and warns', async () => {
  const calls = mock({ save_document: () => { throw { code: 'DiskFull' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain("couldn't save"));
  expect(sent(calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(false);
  expect(bodyBox().textContent).toContain('x');
});

it('body markup is never HTML', async () => {
  mock({ read_document: () => ({ title: 'T', body: '<b>x</b>' }) });
  const { container } = render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  expect(box.textContent).toContain('<b>x</b>');
  expect(container.querySelector('[role="textbox"] b')).toBeNull();
});

it('opening Trash saves pending edits first', async () => {
  const calls = mock({ list_project_trash: () => [] });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: /^Trash/ }));
  await waitFor(() => expect(sent(calls, 'save_document')).toHaveLength(1));
  expect(sent(calls, 'save_document')[0].args.body).toContain('x');
});

it('opening Trash stays on the document when the save fails', async () => {
  mock({ save_document: () => { throw { code: 'DiskFull' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: /^Trash/ }));
  await screen.findByRole('alert');
  expect(bodyBox().textContent).toContain('x');
});

it('an edit typed while the next document is loading is still saved', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const calls = mock({
    read_document: async (a) => {
      if (a.id === 'd2') await gate;
      return { title: `Title ${a.id}`, body: `Body of ${a.id}` };
    },
  });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await waitFor(() => expect(sent(calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(true));
  await user.click(bodyBox());
  await user.keyboard('y');
  release();
  await screen.findByText('Body of d2');
  const saves = sent(calls, 'save_document');
  expect(saves).toHaveLength(1);
  expect(saves[0].args.id).toBe('d1');
  expect(saves[0].args.body).toContain('y');
});

it('Back to Library saves pending edits first', async () => {
  const order: string[] = [];
  const onBack = vi.fn(() => order.push('back'));
  mock({ save_document: () => { order.push('save'); }, close_project: () => { order.push('close'); } });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={onBack} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: '‹ Library' }));
  await waitFor(() => expect(onBack).toHaveBeenCalled());
  expect(order).toEqual(['save', 'close', 'back']);
});

it('Back to Library stays put when the save fails', async () => {
  const onBack = vi.fn();
  const calls = mock({ save_document: () => { throw { code: 'DiskFull' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={onBack} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: '‹ Library' }));
  await screen.findByRole('alert');
  expect(onBack).not.toHaveBeenCalled();
  expect(sent(calls, 'close_project')).toEqual([]);
  expect(bodyBox().textContent).toContain('x');
});

it('the editor is read-only while the project closes, and editable again if closing fails', async () => {
  let fail!: () => void;
  const gate = new Promise<void>((_, rej) => { fail = () => rej({ code: 'Locked' }); });
  mock({ close_project: () => gate });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  await user.click(box);
  await user.click(screen.getByRole('button', { name: '‹ Library' }));
  await waitFor(() => expect(box.getAttribute('contenteditable')).toBe('false'));
  await user.keyboard('z');
  expect(box.textContent).not.toContain('z');
  fail();
  await waitFor(() => expect(box.getAttribute('contenteditable')).toBe('true'));
  await screen.findByRole('alert');
});

it('checklist boxes are dead while the editor is locked, and work again when the lock ends', async () => {
  let fail!: () => void;
  const gate = new Promise<void>((_, rej) => { fail = () => rej({ code: 'Locked' }); });
  const calls = mock({ close_project: () => gate, read_document: () => ({ title: 'List', body: '- [ ] Rope\n' }) });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  await screen.findByRole('checkbox');
  const box = () => screen.getByRole<HTMLInputElement>('checkbox'); // drawn anew with the lock
  expect(box().disabled).toBe(false);
  await user.click(screen.getByRole('button', { name: '‹ Library' }));
  await waitFor(() => expect(box().disabled).toBe(true));
  fail();
  await waitFor(() => expect(box().disabled).toBe(false));
  await user.click(box());
  await waitFor(() => expect(sent(calls, 'save_document').pop()?.args.body).toBe('- [x] Rope\n'), { timeout: 4000 });
});

function mountProfile(body: string, itemType: 'profile' | 'note' = 'profile') {
  const calls = mock();
  let ed!: TiptapEditor;
  const handle = { current: null as EditorHandle | null };
  const doc = { title: 'Lisbon', body, itemType, profileKind: 'place' as const, facts: { names: { other: [] }, fields: [{ label: 'Location', value: '' }], editable: true } };
  const view = render(<Editor ref={handle} project="p1" id="d1" links={noLinks} doc={doc} onState={() => {}} onEdited={() => {}} onWords={() => {}} onRename={async () => {}} onReady={(e) => { ed = e; }} />);
  const text = () => serializeBody(pruneEmptySections(normalizeDoc(ed.getJSON() as any)));
  return { calls, ed: () => ed, handle, text, ...view };
}
const TWO = '## About\n\nx\n\n## History\n\ny\n';
const menuButton = (title: string) => screen.findByRole('button', { name: `Section actions: ${title}` });
const item = (name: string) => screen.getByRole('menuitem', { name }) as HTMLButtonElement;

it('the section menu lists Rename, Move up (disabled for the first), Move down, Remove section', async () => {
  const user = userEvent.setup();
  mountProfile(TWO);
  await user.click(await menuButton('About'));
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent?.replace(/Alt\+./, ''))).toEqual(['Rename', 'Move up', 'Move down', 'Remove section']);
  expect(item('Move up').disabled).toBe(true);
  expect(item('Move down').disabled).toBe(false);
});

it('Escape closes the menu and returns focus to its button', async () => {
  const user = userEvent.setup();
  mountProfile(TWO);
  (await menuButton('History')).focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(item('Rename'));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(await menuButton('History'));
});

it('Rename selects the heading text; Move keeps focus on the moved section', async () => {
  const user = userEvent.setup();
  const { ed, text } = mountProfile(TWO);
  await user.click(await menuButton('History'));
  await user.click(item('Rename'));
  const { from, to } = ed().state.selection;
  expect(ed().state.doc.textBetween(from, to)).toBe('History');
  await user.click(await menuButton('History'));
  await user.click(item('Move up'));
  expect(text()).toBe('## History\n\ny\n\n## About\n\nx\n');
  expect(document.activeElement).toBe(await menuButton('History'));
});

it('a menu left open closes when the document changes', async () => {
  const user = userEvent.setup();
  const { ed } = mountProfile(TWO);
  await user.click(await menuButton('About'));
  act(() => { ed().commands.moveSection(1, -1); });
  expect(screen.queryByRole('menu')).toBeNull();
});

it('Remove section shows the notice; Undo restores; the notice closes on the next edit', async () => {
  const user = userEvent.setup();
  const { ed, text } = mountProfile(TWO);
  await user.click(await menuButton('About'));
  await user.click(item('Remove section'));
  expect(screen.getByRole('status').textContent).toContain('Section removed');
  expect(text()).toBe('## History\n\ny\n');
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  expect(text()).toBe(TWO);
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(await menuButton('About'));
  await user.click(item('Remove section'));
  act(() => { ed().commands.insertContentAt(ed().state.doc.content.size - 1, 'z'); });
  expect(screen.queryByRole('status')).toBeNull();
});

it('only the newest of the field and section notices shows, and undoes what it says', async () => {
  const user = userEvent.setup();
  const { text } = mountProfile(TWO);
  await user.click(await screen.findByRole('button', { name: 'Remove field Location' }));
  await user.click(await menuButton('About'));
  await user.click(item('Remove section'));
  expect(screen.getByRole('status').textContent).toContain('Section removed');
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  expect(text()).toBe(TWO);
  expect(screen.queryByRole('button', { name: 'Remove field Location' })).toBeNull();
});

it('editing a field closes the section notice', async () => {
  const user = userEvent.setup();
  mountProfile(TWO);
  await user.click(await menuButton('About'));
  await user.click(item('Remove section'));
  await user.type(screen.getByRole('textbox', { name: /Location|Value/ }), 'Porto');
  expect(screen.queryByRole('status')).toBeNull();
});

it('a field removed after a section takes over the notice', async () => {
  const user = userEvent.setup();
  const { text } = mountProfile(TWO);
  await user.click(await menuButton('About'));
  await user.click(item('Remove section'));
  await user.click(screen.getByRole('button', { name: 'Remove field Location' }));
  expect(screen.getByRole('status').textContent).toContain('Field removed');
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  expect(screen.getByRole('button', { name: 'Remove field Location' })).toBeTruthy();
  expect(text()).toBe('## History\n\ny\n');
});

it('Add section appends "New section" with its text selected', async () => {
  const user = userEvent.setup();
  const { ed, text } = mountProfile(TWO);
  await user.click(await screen.findByRole('button', { name: 'Add section' }));
  expect(text()).toBe(`${TWO}\n## New section\n`);
  const { from, to } = ed().state.selection;
  expect(ed().state.doc.textBetween(from, to)).toBe('New section');
});

it('a profile with empty sections is not written by opening and leaving it', async () => {
  const { calls, handle, unmount } = mountProfile('## About\n\n## History\n');
  await screen.findAllByRole('button', { name: 'Empty' });
  expect(handle.current!.dirty()).toBe(false);
  await act(() => handle.current!.flush());
  unmount();
  expect(sent(calls, 'save_document')).toEqual([]);
});

it('the body is saved without the blank line left by Empty', async () => {
  const user = userEvent.setup();
  const { calls, handle } = mountProfile('## About\n\n## History\n');
  await user.click((await screen.findAllByRole('button', { name: 'Empty' }))[0]);
  await act(() => handle.current!.flush());
  expect(sent(calls, 'save_document')[0].args.body).toBe('## About\n\n## History\n');
});

it('a locked profile has its section controls off', async () => {
  const user = userEvent.setup();
  const { handle } = mountProfile(TWO);
  await user.click(await menuButton('About'));
  act(() => handle.current!.lock(true));
  expect(screen.queryByRole('menu')).toBeNull();
  await user.click(await menuButton('About'));
  expect(screen.queryByRole('menu')).toBeNull();
  expect((screen.getByRole('button', { name: 'Add section' }) as HTMLButtonElement).disabled).toBe(true);
});

it('notes get no section controls', async () => {
  const { ed, text } = mountProfile(TWO, 'note');
  await waitFor(() => expect(ed()).toBeTruthy());
  expect(screen.queryByRole('button', { name: /Section actions|Add section|^Empty$/ })).toBeNull();
  act(() => { ed().commands.setTextSelection(3); });
  ed().view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
  expect(text()).toBe(TWO);
});

it('sections move and are added after a block that was never closed, which is then closed', async () => {
  const user = userEvent.setup();
  const { text, handle, calls } = mountProfile('## A\n\n```\nfoo\n\n');
  await user.click(await screen.findByRole('button', { name: 'Add section' }));
  await act(() => handle.current!.flush());
  expect(sent(calls, 'save_document')[0].args.body).toBe('## A\n\n```\nfoo\n```\n\n## New section\n');
  await user.click(await menuButton('A'));
  expect(item('Move down').disabled).toBe(false);
  await user.click(item('Move down'));
  expect(text()).toBe('## New section\n\n## A\n\n```\nfoo\n');
});

it('lock makes the title, the details and the body read-only at once, not at the next redraw', () => {
  mock();
  const handle = createRef<EditorHandle>();
  const facts = { names: { first: 'Ana', surname: null, full: null, other: [] }, fields: [{ label: 'Age', value: '' }], editable: true };
  render(<Editor ref={handle} project="p1" id="d1" links={noLinks} doc={{ title: 'Ana', body: 'Hello', itemType: 'profile', profileKind: 'character', facts }} onState={() => {}} onEdited={() => {}} onWords={() => {}} onRename={async () => {}} />);
  const taking = () => [
    ...['Title', 'First name', 'Other names', 'Age'].map((name) => !(screen.getByRole('textbox', { name }) as HTMLInputElement).readOnly),
    document.querySelector('.ProseMirror')!.getAttribute('contenteditable') === 'true',
  ];
  act(() => { // React holds back ordinary redraws until this returns
    handle.current!.lock(true);
    expect(taking()).toEqual([false, false, false, false, false]);
    expect(handle.current!.locked()).toBe(true);
    handle.current!.lock(false);
    expect(taking()).toEqual([true, true, true, true, true]);
  });
});
