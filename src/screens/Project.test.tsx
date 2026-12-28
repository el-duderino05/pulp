// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, configure, fireEvent, getConfig, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import Library from './Library';
import { handleShortcut, listCommands, registerCommand, runCommand } from '../app/commands';
import Project from './Project';
import { t } from '../i18n/en';
import type { OpenedProject, TreeNode } from '../app/core';
import { expectDesignRules } from '../test/designRules';

type CloseEvent = { preventDefault(): void };
const win = vi.hoisted(() => ({
  handler: null as null | ((e: CloseEvent) => Promise<void>),
  destroy: vi.fn(async () => {}),
  unlisten: vi.fn(),
}));
const opener = vi.hoisted(() => ({ openUrl: vi.fn(async (_href: string) => {}) }));
vi.mock('@tauri-apps/plugin-opener', () => opener);
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (h: (e: CloseEvent) => Promise<void>) => { win.handler = h; return win.unlisten; },
    destroy: win.destroy,
  }),
}));

// writeTenMinutes swaps these; restoring them here too means a failing or copied test can never leak them.
const notTitle = { name: (n: string) => n !== 'Title' }; // the sheet's title is a textbox too
const bodyBox = () => screen.getByRole('textbox', notTitle);
const realAsyncWrapper = getConfig().asyncWrapper;
afterEach(() => { vi.useRealTimers(); configure({ asyncWrapper: realAsyncWrapper }); cleanup(); clearMocks(); win.handler = null; win.destroy.mockReset(); win.destroy.mockImplementation(async () => {}); win.unlisten.mockClear(); });

const doc = (id: string, title: string): TreeNode => ({ id, title, kind: 'document', children: [] });
const baseTree = (): TreeNode[] => [
  { id: 'f1', title: 'Manuscript', kind: 'folder', children: [doc('d1', 'Chapter 1'), doc('d2', 'Chapter 2'), { id: 'm1', title: '', kind: 'missing', children: [] }] },
  { id: 'f2', title: 'Part Two', kind: 'folder', children: [doc('d3', 'Scene')] },
];
const noReport = { found: [], missing: [], duplicates: [], copies: [], conflicts: [], recreated: [] };
const opened = (over: Partial<OpenedProject> = {}): OpenedProject => ({
  id: 'p1', name: 'The Harbour', path: 'D:/Pulp/Projects/The Harbour', sync: null,
  tree: baseTree(), report: noReport, firstDocument: 'd1', ...over,
});

function mock(over: Record<string, (args: any) => unknown> = {}, tree = baseTree) {
  const calls: { cmd: string; args: any }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd in over) return over[cmd](args);
    if (cmd === 'project_tree') return tree();
    if (cmd === 'read_document') return { title: `Title ${(args as any).id}`, body: `Body of ${(args as any).id}` };
    if (cmd === 'create_document') return 'new1';
    return null;
  });
  return calls;
}
const item = (name: string) => screen.getByRole('treeitem', { name });
const sent = (calls: { cmd: string; args: any }[], cmd: string) => calls.filter((c) => c.cmd === cmd);

it('opens on first document', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  expect(await screen.findByRole('heading', { name: 'Title d1' })).toBeTruthy();
  expect(within(bodyBox()).getByText('Body of d1')).toBeTruthy();
  expect(item('Chapter 1').getAttribute('aria-selected')).toBe('true');
});

it('rename keeps the typed title', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(item('Chapter 2'));
  await user.keyboard('{F2}');
  await user.keyboard('Capítulo 1: A Chegada? 🌊{Enter}');
  await waitFor(() => expect(sent(calls, 'rename_node')).toHaveLength(1));
  expect(sent(calls, 'rename_node')[0].args).toEqual({ project: 'p1', id: 'd2', title: 'Capítulo 1: A Chegada? 🌊' });
});

it('blank rename restores the old title', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(item('Chapter 2'));
  await user.keyboard('{F2}{Backspace}{Enter}');
  expect(sent(calls, 'rename_node')).toHaveLength(0);
  expect(await screen.findByRole('treeitem', { name: 'Chapter 2' })).toBeTruthy();
  expect(within(screen.getByRole('tree')).queryByRole('textbox')).toBeNull();
});

it('move up is disabled for the first item; reorder sends index-1', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.pointer({ keys: '[MouseRight]', target: item('Chapter 1') });
  expect((screen.getByRole('menuitem', { name: 'Move up' }) as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard('{Escape}');
  await user.pointer({ keys: '[MouseRight]', target: item('Chapter 2') });
  await user.click(screen.getByRole('menuitem', { name: 'Move up' }));
  await waitFor(() => expect(sent(calls, 'reorder_node')).toHaveLength(1));
  expect(sent(calls, 'reorder_node')[0].args).toEqual({ project: 'p1', id: 'd2', index: 0 });
});

it('move to folder lists folders and calls move_document; folders do not offer it', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.pointer({ keys: '[MouseRight]', target: item('Part Two') });
  expect(screen.queryByRole('menuitem', { name: 'Move to folder…' })).toBeNull();
  await user.keyboard('{Escape}');
  await user.pointer({ keys: '[MouseRight]', target: item('Chapter 1') });
  await user.click(screen.getByRole('menuitem', { name: 'Move to folder…' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Part Two' }));
  await waitFor(() => expect(sent(calls, 'move_document')).toHaveLength(1));
  expect(sent(calls, 'move_document')[0].args).toEqual({ project: 'p1', id: 'd1', folder: 'f2', index: 1 });
});

it('trash clears the pane when the open item is trashed', async () => {
  let gone = false;
  const calls = mock({ trash_node: () => { gone = true; return 'e1'; } }, () => {
    const t = baseTree();
    if (gone) t[0].children.shift();
    return t;
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  item('Chapter 1').focus();
  await user.keyboard('{Delete}');
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Title d1' })).toBeNull());
  expect(sent(calls, 'trash_node')[0].args).toEqual({ project: 'p1', id: 'd1' });
  expect(screen.queryByRole('treeitem', { name: 'Chapter 1' })).toBeNull();
});

it("missing items are greyed and can't be opened", async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const m = item(t('project.missing'));
  expect(m.getAttribute('aria-disabled')).toBe('true');
  expect(m.getAttribute('title')).toBe(t('project.missingWhy'));
  await user.click(m);
  await user.keyboard('{Enter}');
  expect(sent(calls, 'read_document').some((c) => c.args.id === 'm1')).toBe(false);
});

it('missing items have no menu and ignore rename and trash keys', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const m = item(t('project.missing'));
  await user.pointer({ keys: '[MouseRight]', target: m });
  expect(screen.queryByRole('menu')).toBeNull();
  m.focus();
  await user.keyboard('{F2}{Delete}{Backspace}');
  expect(within(screen.getByRole('tree')).queryByRole('textbox')).toBeNull();
  expect(sent(calls, 'trash_node')).toEqual([]);
});

it('Backspace trashes the focused item like Delete (the Mac delete key)', async () => {
  const calls = mock({ trash_node: () => 'e1' });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  item('Chapter 2').focus();
  await user.keyboard('{Backspace}');
  await waitFor(() => expect(sent(calls, 'trash_node')[0].args).toEqual({ project: 'p1', id: 'd2' }));
});

it('notice shows the report counts and details', async () => {
  mock();
  const report = { ...noReport, found: ['Loose.md'], recreated: ['Notes', 'Extra'] };
  const user = userEvent.setup();
  render(<Project opened={opened({ report })} onBack={vi.fn()} />);
  const notice = (await screen.findByText(/found 1 document/)).closest('.banner-info') as HTMLElement;
  expect(notice.textContent).toContain(t('report.found', { n: 1 }));
  expect(notice.textContent).toContain(t('report.recreated', { list: 'Notes, Extra' }));
  expect(notice.textContent).not.toContain('lost their file');
  expect(screen.queryByText('Loose.md')).toBeNull();
  await user.click(within(notice).getByRole('button', { name: 'Details' }));
  expect(screen.getByText('Loose.md')).toBeTruthy();
  await user.click(within(notice).getByRole('button', { name: 'Dismiss' }));
  expect(document.querySelector('.banner-info')).toBeNull();
});

it('no notice when the report is empty', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  expect(document.querySelector('.banner-info')).toBeNull();
});

it('body text is shown as text', async () => {
  mock({ read_document: () => ({ title: 'T', body: '<b>x</b>\n\nSecond paragraph' }) });
  const { container } = render(<Project opened={opened()} onBack={vi.fn()} />);
  expect(await screen.findByText('<b>x</b>')).toBeTruthy(); // literal text
  expect(container.querySelector('[role="textbox"] b')).toBeNull();
  expect(container.querySelectorAll('[role="textbox"] p').length).toBe(2);
});

it('keyboard: arrows move selection, Enter opens, Shift+F10 opens the menu', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  item('Chapter 1').focus();
  await user.keyboard('{ArrowDown}');
  expect(item('Chapter 2').getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(item('Chapter 2'));
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('heading', { name: 'Title d2' })).toBeTruthy();
  expect(sent(calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(true);
  await user.keyboard('{Shift>}{F10}{/Shift}');
  expect(screen.getByRole('menu')).toBeTruthy();
});

it('the tree Move to trash row has a trash icon', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.pointer({ keys: '[MouseRight]', target: item('Chapter 1') });
  expect(screen.getByRole('menuitem', { name: t('command.trash') }).querySelector('svg')).toBeTruthy();
});

it('Document button goes in the parent folder, titled Untitled, and opens rename', async () => {
  let made = false;
  const calls = mock({ create_document: () => { made = true; return 'new1'; } }, () => {
    const t = baseTree();
    if (made) t[1].children.push(doc('new1', 'Untitled'));
    return t;
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(item('Scene'));
  await user.click(screen.getByRole('button', { name: 'Document' }));
  await waitFor(() => expect(sent(calls, 'create_document')).toHaveLength(1));
  expect(sent(calls, 'create_document')[0].args).toEqual({ project: 'p1', folder: 'f2', title: 'Untitled' });
  expect(await within(screen.getByRole('tree')).findByRole('textbox')).toBeTruthy();
});

it('shows storage line, trash count, and Library link closes the project', async () => {
  const calls = mock({ list_project_trash: () => [{}, {}] });
  const onBack = vi.fn();
  const user = userEvent.setup();
  render(<Project opened={opened({ sync: 'OneDrive' })} onBack={onBack} />);
  await user.click(screen.getByRole('button', { name: t('project.whereLabel', { name: 'The Harbour' }) }));
  expect(screen.getByText('Saved in D:/Pulp/Projects/The Harbour · inside OneDrive')).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(await screen.findByRole('button', { name: 'Trash · 2' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '‹ Library' }));
  await waitFor(() => expect(onBack).toHaveBeenCalled());
  expect(sent(calls, 'close_project')[0].args).toEqual({ project: 'p1' });
});

it('renaming the open document updates the pane heading', async () => {
  let renamed = false;
  mock({ rename_node: () => { renamed = true; return null; }, read_document: () => ({ title: renamed ? 'Brand new' : 'Old title', body: 'x' }) },
    () => { const t = baseTree(); if (renamed) t[0].children[0].title = 'Brand new'; return t; });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Old title' });
  item('Chapter 1').focus();
  await user.keyboard('{F2}Brand new{Enter}');
  expect(await screen.findByRole('heading', { name: 'Brand new' })).toBeTruthy();
});

it('Document button under a collapsed folder opens rename on the new item', async () => {
  let made = false;
  mock({ create_document: () => { made = true; return 'new1'; } }, () => {
    const t = baseTree();
    if (made) t[1].children.push(doc('new1', 'Untitled'));
    return t;
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(item('Part Two')); // collapses it
  expect(screen.queryByRole('treeitem', { name: 'Scene' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Document' }));
  const input = await within(screen.getByRole('tree')).findByRole('textbox');
  expect(document.activeElement).toBe(input);
});

it('failed action keeps the tree and shows the message', async () => {
  const calls = mock({ rename_node: () => { throw { code: 'Locked', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(item('Chapter 2'));
  await user.keyboard('{F2}New name{Enter}');
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain(t('error.Locked'));
  expect(sent(calls, 'rename_node')).toHaveLength(1);
  expect(screen.getByRole('treeitem', { name: 'Chapter 2' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('notice.dismiss') }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a rejected command from a button shows in the banner', async () => {
  mock({ create_document: () => { throw { code: 'DiskFull', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(screen.getByRole('button', { name: t('project.newDocument') }));
  expect((await screen.findByRole('alert')).textContent).toContain(t('error.DiskFull'));
});

function Shell() {
  const [p, setP] = useState(true);
  return p ? <Project opened={opened()} onBack={() => setP(false)} /> : <Library onOpen={vi.fn()} />;
}

it('a rejected shortcut shows in the active screen banner and is gone after navigating away', async () => {
  mock({ list_projects: () => [] });
  const user = userEvent.setup();
  const off = registerCommand({ id: 'x', label: 'command.rename', shortcut: 'Ctrl+Shift+9', run: async () => { throw { code: 'Locked', detail: '' }; } });
  render(<Shell />);
  await screen.findByRole('heading', { name: 'Title d1' });
  act(() => { handleShortcut({ key: '9', ctrlKey: true, shiftKey: true } as KeyboardEvent); });
  expect((await screen.findByRole('alert')).textContent).toContain(t('error.Locked'));
  await user.click(screen.getByRole('button', { name: t('project.back') }));
  expect(await screen.findByRole('heading', { name: t('library.title') })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  off();
});

const ctrlShiftS = () => act(() => { handleShortcut({ key: 'S', ctrlKey: true, shiftKey: true } as KeyboardEvent); });

it('named snapshot: Ctrl+Shift+S opens the dialog; blank is refused; Enter saves with the trimmed name', async () => {
  const calls = mock({ take_snapshot: () => 's1' });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  ctrlShiftS();
  const input = await screen.findByRole('textbox', { name: t('snapshot.nameLabel') });
  expect((screen.getByRole('button', { name: t('snapshot.confirm') }) as HTMLButtonElement).disabled).toBe(true);
  await user.type(input, '   {Enter}');
  expect(sent(calls, 'take_snapshot')).toEqual([]);
  await user.type(input, '  Before the rewrite {Enter}');
  await waitFor(() => expect(sent(calls, 'take_snapshot')).toHaveLength(1));
  expect(sent(calls, 'take_snapshot')[0].args).toEqual({ project: 'p1', id: 'd1', kind: { kind: 'named', name: 'Before the rewrite' } });
  expect((await screen.findByText(t('snapshot.saved')))).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('snapshot list shows names and kinds, newest first', async () => {
  const rows = [
    { id: 's2', takenAt: '2026-11-27T12:00:00Z', reason: 'named', name: 'Before the big rewrite' },
    { id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null },
  ];
  const calls = mock({ list_snapshots: () => rows });
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await act(async () => { await runCommand('snapshot.list'); });
  const items = await screen.findAllByRole('listitem');
  expect(sent(calls, 'list_snapshots')[0].args).toEqual({ project: 'p1', id: 'd1' });
  expect(items[0].textContent).toContain('Before the big rewrite');
  expect(items[1].textContent).toContain(t('snapshot.timer'));
});

it('restore flushes first and the old text is not saved over it', async () => {
  const calls = mock({
    list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
    read_document: (a) => ({ title: `Title ${a.id}`, body: calls.some((c) => c.cmd === 'restore_snapshot') ? 'Restored text' : `Body of ${a.id}` }),
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await act(async () => { await runCommand('snapshot.list'); });
  await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
  expect(await screen.findByText(t('snapshot.restored'))).toBeTruthy();
  expect(await screen.findByText('Restored text')).toBeTruthy();
  const order = calls.map((c) => c.cmd).filter((c) => ['save_document', 'restore_snapshot', 'read_document'].includes(c));
  const at = order.indexOf('restore_snapshot');
  expect(order[at - 1]).toBe('save_document');
  expect(order[at + 1]).toBe('read_document');
  expect(order.slice(at + 1)).not.toContain('save_document');
  expect(sent(calls, 'restore_snapshot')[0].args).toEqual({ project: 'p1', id: 'd1', snapshot: 's1' });
  expect(bodyBox().textContent).toBe('Restored text');
});

it('close snapshot on switch only after edits', async () => {
  const calls = mock({ take_snapshot: () => 's1' });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(sent(calls, 'take_snapshot')).toEqual([]);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(item('Chapter 1'));
  await screen.findByRole('heading', { name: 'Title d1' });
  expect(sent(calls, 'take_snapshot')).toHaveLength(1);
  expect(sent(calls, 'take_snapshot')[0].args).toEqual({ project: 'p1', id: 'd2', kind: { kind: 'close' } });
  const order = calls.map((c) => c.cmd);
  expect(order.indexOf('save_document')).toBeLessThan(order.indexOf('take_snapshot'));
});

it('close snapshot on Back is taken after the save and before the project closes', async () => {
  const calls = mock({ take_snapshot: () => 's1' });
  const onBack = vi.fn();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={onBack} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: t('project.back') }));
  await waitFor(() => expect(onBack).toHaveBeenCalled());
  const order = calls.map((c) => c.cmd);
  expect(order.indexOf('take_snapshot')).toBeGreaterThan(order.indexOf('save_document'));
  expect(order.indexOf('take_snapshot')).toBeLessThan(order.indexOf('close_project'));
});

it('Back: a failed close snapshot stays on the project with the error and an editable editor; a second Back goes ahead', async () => {
  const calls = mock({ take_snapshot: () => { throw { code: 'DiskFull', detail: '' }; } });
  const onBack = vi.fn();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={onBack} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: t('project.back') }));
  expect((await screen.findByRole('alert')).textContent).toContain(t('error.DiskFull'));
  expect(onBack).not.toHaveBeenCalled();
  expect(sent(calls, 'close_project')).toEqual([]);
  expect(bodyBox().getAttribute('contenteditable')).toBe('true');
  await user.click(screen.getByRole('button', { name: t('project.back') }));
  await waitFor(() => expect(onBack).toHaveBeenCalled());
  expect(sent(calls, 'take_snapshot')).toHaveLength(1);
});

it('a failed close snapshot on a document switch shows the error and still switches', async () => {
  mock({ take_snapshot: () => { throw { code: 'DiskFull', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(item('Chapter 2'));
  expect(await screen.findByRole('heading', { name: 'Title d2' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain(t('error.DiskFull'));
});

it('restore: if the re-read fails the stale editor stays locked, nothing is saved over, and reopening reloads it', async () => {
  let recovered = false;
  const calls = mock({
    list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
    read_document: (a) => {
      if (!recovered && calls.some((c) => c.cmd === 'restore_snapshot')) throw { code: 'DiskFull', detail: '' };
      return { title: `Title ${a.id}`, body: recovered ? 'Restored text' : `Body of ${a.id}` };
    },
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await act(async () => { await runCommand('snapshot.list'); });
  await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
  expect((await screen.findByRole('alert')).textContent).toContain(t('error.DiskFull'));
  expect(bodyBox().getAttribute('contenteditable')).toBe('false');
  await user.keyboard('y');
  await new Promise((r) => setTimeout(r, 50));
  const order = calls.map((c) => c.cmd);
  expect(order.slice(order.indexOf('restore_snapshot') + 1)).not.toContain('save_document');
  recovered = true;
  await user.click(item('Chapter 2'));
  await user.click(item('Chapter 1'));
  await waitFor(() => expect(bodyBox().textContent).toBe('Restored text'));
  expect(bodyBox().getAttribute('contenteditable')).toBe('true');
});

const ctrlE = () => act(() => { handleShortcut({ key: 'e', ctrlKey: true } as KeyboardEvent); });

it('Revise is the default: tree, toolbar with the mode group, and one status in the footer', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  expect(screen.getByRole('tree')).toBeTruthy();
  const group = screen.getByRole('group', { name: t('editor.mode') });
  expect(within(group).getByRole('button', { name: t('editor.revise') }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: t('snapshot.save') })).toBeTruthy();
  expect(screen.getByRole('button', { name: t('snapshot.list') })).toBeTruthy();
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toBe(t('editor.saved'));
});

it('mode buttons expose aria-pressed and switch the mode', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const group = () => screen.getByRole('group', { name: t('editor.mode') });
  const btn = (n: string) => within(group()).getByRole('button', { name: n });
  expect(btn(t('editor.write')).getAttribute('aria-pressed')).toBe('false');
  await user.click(btn(t('editor.write')));
  expect(screen.queryByRole('group', { name: t('editor.mode') })).toBeNull(); // Write has no toolbar
  await user.click(screen.getByRole('button', { name: t('editor.toRevise') }));
  expect(btn(t('editor.revise')).getAttribute('aria-pressed')).toBe('true');
  expect(btn(t('editor.write')).getAttribute('aria-pressed')).toBe('false');
});

it('Write hides the tree; Revise shows it', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  ctrlE();
  expect(screen.queryByRole('tree')).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('button', { name: t('snapshot.save') })).toBeNull();
  const bar = screen.getByRole('status').parentElement as HTMLElement;
  expect(bar.textContent).toContain('Title d1');
  expect(bar.textContent).toContain(t('editor.words', { n: 3 }));
  expect(bar.textContent).toContain(t('editor.saved'));
  expect(screen.getAllByRole('status')).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: t('editor.toRevise') }));
  expect(screen.getByRole('tree')).toBeTruthy();
  expect((screen.getByRole('status').parentElement as HTMLElement).textContent).toContain(t('editor.words', { n: 3 }));
});

it('Ctrl+E switches mode and keeps the cursor and text', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  await user.click(box);
  await user.keyboard('abc');
  const sel = () => window.getSelection();
  const before = { text: box.textContent, anchor: sel()?.anchorOffset, node: sel()?.anchorNode };
  ctrlE();
  expect(bodyBox()).toBe(box);
  expect(box.textContent).toBe(before.text);
  expect(sel()?.anchorNode).toBe(before.node);
  expect(sel()?.anchorOffset).toBe(before.anchor);
  expect(document.activeElement).toBe(box); // focus stays where it was
  ctrlE();
  expect(bodyBox()).toBe(box);
  expect(box.textContent).toBe(before.text);
});

it("Ctrl+E doesn't pull focus into the editor when it wasn't there", async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('textbox', notTitle);
  item('Chapter 1').focus();
  ctrlE();
  expect(document.activeElement).not.toBe(bodyBox());
});

it('the mode goes back to Revise when a project opens again', async () => {
  mock();
  const { unmount } = render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('textbox', notTitle);
  ctrlE();
  expect(screen.queryByRole('tree')).toBeNull();
  unmount();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('textbox', notTitle);
  expect(screen.getByRole('tree')).toBeTruthy();
});

it('the word count follows the text after a pause', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('Hi there all ');
  await waitFor(() => expect((screen.getByRole('status').parentElement as HTMLElement).textContent).toContain(t('editor.words', { n: 6 })));
});

it('save failure shows the banner and Not saved yet; success clears it', async () => {
  let fails = 1;
  const calls = mock({ save_document: () => { if (fails-- > 0) throw { code: 'Locked', detail: '' }; return null; } });
  render(<Project opened={opened()} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  // Testing Library's async wrapper waits on a real timer, which fake timers would freeze.
  const { asyncWrapper } = getConfig();
  configure({ asyncWrapper: (cb) => cb() });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const user = userEvent.setup({ delay: null });
  try {
    await user.click(box);
    await user.keyboard('x');
    await act(async () => {});
    expect(box.textContent).toContain('x');
    expect(screen.getByRole('status').textContent).toBe(t('editor.unsaved'));
    await act(async () => { vi.advanceTimersByTime(2100); });
    expect(sent(calls, 'save_document')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toContain(t('editor.saveFailed', { reason: t('error.Locked') }));
    expect(screen.getByRole('status').textContent).toBe(t('editor.unsaved'));
    await act(async () => { vi.advanceTimersByTime(5100); });
    expect(sent(calls, 'save_document')).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(t('editor.saved'));
  } finally {
    vi.useRealTimers();
    configure({ asyncWrapper });
  }
});

it('new project focuses the editor', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
});

it('reopening an existing project puts the cursor in its document', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox', notTitle);
  await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
});

it('opening a project does not steal focus from something already focused', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  screen.getByRole('button', { name: t('project.back') }).focus(); // the user got there first
  const box = await screen.findByRole('textbox', notTitle);
  await act(async () => {});
  expect(box.contains(document.activeElement)).toBe(false);
});

it('switch with a failing save keeps the editor', async () => {
  const calls = mock({ save_document: () => { throw { code: 'Locked', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(item('Chapter 2'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(t('error.Locked')));
  expect(screen.getByRole('heading', { name: 'Title d1' })).toBeTruthy();
  expect(bodyBox().textContent).toContain('x');
  expect(sent(calls, 'read_document').filter((c) => c.args.id === 'd2')).toEqual([]);
  expect(item('Chapter 1').getAttribute('aria-selected')).toBe('true');
});

it('back flushes, snapshots, then closes', async () => {
  const calls = mock({ take_snapshot: () => 's1' });
  const onBack = vi.fn();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={onBack} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await user.click(screen.getByRole('button', { name: t('project.back') }));
  await waitFor(() => expect(onBack).toHaveBeenCalled());
  const wanted = ['save_document', 'take_snapshot', 'close_project'];
  expect(calls.map((c) => c.cmd).filter((c) => wanted.includes(c))).toEqual(wanted);
  expect(sent(calls, 'take_snapshot')[0].args.kind).toEqual({ kind: 'close' });
});

const closeWindow = async () => {
  await waitFor(() => expect(win.handler).not.toBeNull());
  const preventDefault = vi.fn();
  await act(async () => { await win.handler!({ preventDefault }); });
  return preventDefault;
};
// The message has been up for two seconds by the time `then` asks.
const calmly = async <T,>(then: () => Promise<T>) => {
  const now = performance.now.bind(performance);
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 2000);
  try { return await then(); } finally { clock.mockRestore(); }
};

it('close with a failing save is blocked once', async () => {
  const calls = mock({ save_document: () => { throw { code: 'Locked', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  expect((await closeWindow())).toHaveBeenCalled();
  expect(screen.getAllByRole('alert').map((a) => a.textContent).join()).toContain(t('editor.closeBlocked'));
  expect(win.destroy).not.toHaveBeenCalled();
  await calmly(closeWindow);
  expect(win.destroy).toHaveBeenCalledTimes(1);
  expect(sent(calls, 'close_project')).toEqual([]);
});

it('close after a good save destroys the window after the snapshot', async () => {
  const order: string[] = [];
  const calls = mock({ take_snapshot: () => { order.push('snapshot'); return 's1'; } });
  win.destroy.mockImplementation(async () => { order.push('destroy'); });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  expect(await closeWindow()).toHaveBeenCalled();
  expect(order).toEqual(['snapshot', 'destroy']);
  expect(calls.map((c) => c.cmd).indexOf('save_document')).toBeLessThan(calls.map((c) => c.cmd).indexOf('take_snapshot'));
  expect(sent(calls, 'take_snapshot')[0].args.kind).toEqual({ kind: 'close' });
  expect(sent(calls, 'close_project')).toEqual([]);
});

it('close still quits when the close snapshot fails', async () => {
  mock({ take_snapshot: () => { throw { code: 'DiskFull', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await closeWindow();
  expect(win.destroy).toHaveBeenCalledTimes(1);
});

it('a good save after a blocked close re-arms the warning', async () => {
  let fails = 1;
  mock({ save_document: () => { if (fails-- > 0) throw { code: 'Locked', detail: '' }; return null; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await closeWindow(); // blocked: the save failed
  expect(win.destroy).not.toHaveBeenCalled();
  await user.keyboard('y');
  await closeWindow(); // the save works now, so this one saves and quits
  expect(win.destroy).toHaveBeenCalledTimes(1);
});

it('the close handler is removed when the project unmounts', async () => {
  mock();
  const { unmount } = render(<Project opened={opened()} onBack={vi.fn()} />);
  await waitFor(() => expect(win.handler).not.toBeNull());
  unmount();
  await waitFor(() => expect(win.unlisten).toHaveBeenCalledTimes(1));
});

it('capability allows destroy', () => {
  const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8'));
  expect(caps.permissions).toContain('core:window:allow-destroy');
});

it('coming back from the Trash shows the saved text, and the next save keeps it', async () => {
  let disk = 'Hello';
  const calls = mock({
    read_document: (a) => ({ title: `Title ${a.id}`, body: disk }),
    save_document: (a) => { disk = a.body; return null; },
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('XYZ');
  await act(async () => { await runCommand('project.showTrash'); });
  expect(disk).toContain('XYZ');
  await user.click(await screen.findByRole('button', { name: t('trash.backToProject') }));
  await waitFor(() => expect(bodyBox().textContent).toContain('XYZ'));
  await user.click(bodyBox());
  await user.keyboard('Q');
  await act(async () => { await runCommand('project.showTrash'); }); // flushes the save
  const last = sent(calls, 'save_document').slice(-1)[0].args.body as string;
  expect(last).toContain('Q');
  expect(last).toContain('XYZ');
});

it('when the document cannot be read again after the Trash, a button shows it again', async () => {
  let failNext = false;
  mock({
    read_document: (a) => {
      if (failNext) { failNext = false; throw { code: 'Locked', detail: '' }; }
      return { title: `Title ${a.id}`, body: 'Hello' };
    },
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('textbox', notTitle);
  await act(async () => { await runCommand('project.showTrash'); });
  failNext = true;
  await user.click(await screen.findByRole('button', { name: t('trash.backToProject') }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  await user.click(await screen.findByRole('button', { name: t('project.showAgain') }));
  await waitFor(() => expect(bodyBox().textContent).toContain('Hello'));
  expect(screen.queryByRole('button', { name: t('project.showAgain') })).toBeNull();
});

it('a document that is gone after the Trash leaves an empty pane with nothing to show again', async () => {
  let tree = baseTree();
  mock({}, () => tree);
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('textbox', notTitle);
  await act(async () => { await runCommand('project.showTrash'); });
  tree = [{ ...baseTree()[0], children: baseTree()[0].children.filter((c) => c.id !== 'd1') }, baseTree()[1]];
  await user.click(await screen.findByRole('button', { name: t('trash.backToProject') }));
  await waitFor(() => expect(screen.queryByRole('treeitem', { name: 'Chapter 1' })).toBeNull());
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: t('project.showAgain') })).toBeNull();
});

it('two close requests during one failing save are blocked; a later one quits', async () => {
  mock({ save_document: () => { throw { code: 'Locked', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox', notTitle));
  await user.keyboard('x');
  await waitFor(() => expect(win.handler).not.toBeNull());
  const preventDefault = vi.fn();
  await act(async () => { await Promise.all([win.handler!({ preventDefault }), win.handler!({ preventDefault })]); });
  expect(preventDefault).toHaveBeenCalledTimes(2);
  expect(win.destroy).not.toHaveBeenCalled();
  expect(screen.getAllByRole('alert').map((a) => a.textContent).join()).toContain(t('editor.closeBlocked'));
  await calmly(closeWindow);
  expect(win.destroy).toHaveBeenCalledTimes(1);
});

// Ten edits a minute apart make ten minutes of active writing.
// The clock reads Date.now when it is made, so the fake clock starts before render (and keeps pace with real time until then).
async function writeTenMinutes(calls: { cmd: string; args: any }[]) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
  const { asyncWrapper } = getConfig();
  try {
    render(<Project opened={opened()} onBack={vi.fn()} />);
    const box = await screen.findByRole('textbox', notTitle);
    configure({ asyncWrapper: (cb) => cb() });
    const user = userEvent.setup({ delay: null });
    await user.click(box);
    for (const c of 'abcdefghij') {
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await user.keyboard(c);
    }
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  } finally {
    vi.useRealTimers();
    configure({ asyncWrapper });
  }
  return calls;
}

it('after ten minutes of writing, the text is saved and then an automatic snapshot is taken', async () => {
  const calls = mock({ take_snapshot: () => 's1' });
  await writeTenMinutes(calls);
  const snaps = sent(calls, 'take_snapshot');
  expect(snaps).toHaveLength(1);
  expect(snaps[0].args).toEqual({ project: 'p1', id: 'd1', kind: { kind: 'timer' } });
  const at = calls.findIndex((c) => c.cmd === 'take_snapshot');
  const before = calls.slice(0, at).filter((c) => c.cmd === 'save_document').slice(-1)[0];
  expect(before?.args.body).toContain('j'); // the last edit was saved before the snapshot
});

it('no automatic snapshot is taken when the save fails', async () => {
  const calls = mock({ save_document: () => { throw { code: 'Locked', detail: '' }; }, take_snapshot: () => 's1' });
  await writeTenMinutes(calls);
  expect(sent(calls, 'save_document').length).toBeGreaterThan(0);
  expect(sent(calls, 'take_snapshot')).toEqual([]);
});

it('the tree panel is a panel; the name button opens the path popover, Escape closes it and returns focus', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  expect(screen.getByRole('navigation').classList.contains('panel')).toBe(true);
  expect(document.querySelector('.project-foot')).toBeNull();
  const name = screen.getByRole('button', { name: t('project.whereLabel', { name: 'The Harbour' }) });
  expect(name.getAttribute('aria-expanded')).toBe('false');
  expect(document.body.textContent).not.toContain('D:/Pulp/Projects/The Harbour');
  await user.click(name);
  const pop = screen.getByRole('dialog', { name: t('project.whereLabel', { name: 'The Harbour' }) });
  expect(pop.textContent).toContain('D:/Pulp/Projects/The Harbour');
  expect(pop.getAttribute('aria-modal')).not.toBe('true');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(name);
  await user.click(name);
  await user.click(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a cloud icon labelled in sync sits beside the name only when the project is synced', async () => {
  mock();
  const { unmount } = render(<Project opened={opened({ sync: 'OneDrive' })} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const icon = screen.getByRole('img', { name: t('project.inSync', { sync: 'OneDrive' }) });
  expect(icon.querySelector('svg')).not.toBeNull();
  unmount();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  expect(screen.queryByRole('img')).toBeNull();
});

it('the slim bar holds the mode toggle, words, status and the snapshot icon buttons; the old toolbar and footer are gone', async () => {
  const calls = mock({ list_snapshots: () => [], take_snapshot: () => 's1' });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const bar = screen.getByRole('toolbar', { name: t('editor.toolbar') });
  expect(bar.classList.contains('slim-bar')).toBe(true);
  expect(within(bar).getByRole('group', { name: t('editor.mode') })).toBeTruthy();
  expect(bar.textContent).toContain(t('editor.words', { n: 3 }));
  expect(within(bar).getByRole('status').textContent).toBe(t('editor.saved'));
  expect(document.querySelector('.toolbar')).toBeNull();
  expect(document.querySelector('.project-footer')).toBeNull();
  await user.click(within(bar).getByRole('button', { name: t('snapshot.list') }));
  await waitFor(() => expect(sent(calls, 'list_snapshots')).toHaveLength(1));
  await user.click(await screen.findByRole('button', { name: t('common.close') }));
  await user.click(within(bar).getByRole('button', { name: t('snapshot.save') }));
  expect(await screen.findByRole('textbox', { name: t('snapshot.nameLabel') })).toBeTruthy();
});

it('the editor sits in a sheet inside the desk; Write keeps the project-write root and has no tree', async () => {
  mock();
  const { container } = render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const sheet = container.querySelector('.sheet') as HTMLElement;
  expect(sheet.querySelector('[role="textbox"]')).not.toBeNull();
  expect(sheet.closest('.desk')).not.toBeNull();
  expect(container.querySelector('.project-write')).toBeNull();
  ctrlE();
  expect(container.querySelector('.project.project-write')).not.toBeNull();
  expect(screen.queryByRole('tree')).toBeNull();
});

it('a missing tree item shows a warning icon and its reason as text', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const m = item(t('project.missing'));
  expect(m.querySelector('svg')).not.toBeNull();
  expect(m.textContent).toContain(t('project.missingWhy'));
});

it('the design rules hold in Revise, in Write and with each snapshot dialog open', async () => {
  mock({ list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }] });
  const user = userEvent.setup();
  const { container } = render(<Project opened={opened({ sync: 'OneDrive' })} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  expectDesignRules(container);
  ctrlShiftS();
  await screen.findByRole('textbox', { name: t('snapshot.nameLabel') });
  expectDesignRules(container);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await act(async () => { await runCommand('snapshot.list'); });
  await screen.findByRole('dialog');
  expectDesignRules(container);
  await user.click(screen.getByRole('button', { name: t('common.close') }));
  ctrlE();
  expectDesignRules(container);
});

it('the new-item commands have their own clear names, apart from the button labels', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const label = (id: string) => listCommands().find((c) => c.id === id)?.label;
  expect(t(label('project.newDocument')!)).toBe('New document');
  expect(t(label('project.newFolder')!)).toBe('New folder');
});

function fakeNarrow(matches: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: matches && q === '(max-width: 720px)', media: q,
    addEventListener: () => {}, removeEventListener: () => {},
  }));
}

it('in a narrow window the tree is a drawer opened from the slim bar; Escape closes it and focus returns', async () => {
  fakeNarrow(true);
  try {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    expect(screen.queryByRole('tree')).toBeNull();
    const btn = within(screen.getByRole('toolbar')).getByRole('button', { name: t('project.showTree') });
    await user.click(btn);
    const drawer = screen.getByRole('dialog', { name: t('project.nav') });
    expect(drawer.getAttribute('aria-modal')).toBe('false');
    expect(drawer.contains(document.activeElement)).toBe(true);
    expect(within(drawer).getByRole('tree')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();
    expect(document.activeElement).toBe(btn);
  } finally { vi.unstubAllGlobals(); }
});

it('choosing a document in the drawer closes it and returns focus to the button', async () => {
  fakeNarrow(true);
  try {
    const calls = mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    const btn = screen.getByRole('button', { name: t('project.showTree') });
    await user.click(btn);
    await user.click(item("Chapter 2"));
    await waitFor(() => expect(sent(calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(true));
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();
    expect(document.activeElement).toBe(btn);
  } finally { vi.unstubAllGlobals(); }
});

it('in a wide window there is no drawer button and the tree shows as before', async () => {
  fakeNarrow(false);
  try {
    mock();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    expect(screen.queryByRole('button', { name: t('project.showTree') })).toBeNull();
    expect(screen.getByRole('tree')).toBeTruthy();
  } finally { vi.unstubAllGlobals(); }
});

it('Escape is layered: the path popover closes first, then the drawer, each returning focus', async () => {
  fakeNarrow(true);
  try {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    const btn = screen.getByRole('button', { name: t('project.showTree') });
    await user.click(btn);
    const name = screen.getByRole('button', { name: t('project.whereLabel', { name: 'The Harbour' }) });
    await user.click(name);
    expect(screen.getByText(/D:\/Pulp\/Projects/)).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/D:\/Pulp\/Projects/)).toBeNull();
    expect(screen.getByRole('dialog', { name: t('project.nav') })).toBeTruthy();
    expect(document.activeElement).toBe(name);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();
    expect(document.activeElement).toBe(btn);
  } finally { vi.unstubAllGlobals(); }
});

it('Escape in a dialog over the drawer closes only the dialog', async () => {
  fakeNarrow(true);
  try {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    await user.click(screen.getByRole('button', { name: t('project.showTree') }));
    await user.click(within(screen.getByRole('toolbar')).getByRole('button', { name: t('snapshot.save') }));
    const field = await screen.findByRole('textbox', { name: t('snapshot.nameLabel') });
    field.focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: t('snapshot.nameLabel') })).toBeNull();
    expect(screen.getByRole('dialog', { name: t('project.nav') })).toBeTruthy();
  } finally { vi.unstubAllGlobals(); }
});

it('Escape on a tree context menu in the drawer closes only the menu', async () => {
  fakeNarrow(true);
  try {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    await user.click(screen.getByRole('button', { name: t('project.showTree') }));
    item('Chapter 2').focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: t('project.nav') })).toBeTruthy();
  } finally { vi.unstubAllGlobals(); }
});

it('clicking the scrim behind the drawer closes it and focus returns to the button', async () => {
  fakeNarrow(true);
  try {
    mock();
    const user = userEvent.setup();
    const { container } = render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    const btn = screen.getByRole('button', { name: t('project.showTree') });
    await user.click(btn);
    const scrim = container.querySelector('.drawer-scrim');
    expect(scrim).toBeTruthy();
    await user.click(scrim!);
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();
    expect(container.querySelector('.drawer-scrim')).toBeNull();
    expect(document.activeElement).toBe(btn);
  } finally { vi.unstubAllGlobals(); }
});

it('works with a matchMedia that only has addListener', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q === '(max-width: 720px)', media: q, addListener: () => {}, removeListener: () => {},
  }));
  try {
    mock();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    expect(screen.getByRole('button', { name: t('project.showTree') })).toBeTruthy();
  } finally { vi.unstubAllGlobals(); }
});

it('entering Write closes the drawer', async () => {
  fakeNarrow(true);
  try {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    await user.click(screen.getByRole('button', { name: t('project.showTree') }));
    ctrlE();
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();
    ctrlE();
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

// --- Notes and profiles (M1b Task 6) ---
const roleTree = (): TreeNode[] => [
  { id: 'f1', title: 'Manuscript', kind: 'folder', role: 'manuscript', children: [doc('d1', 'Chapter 1'), doc('d2', 'Chapter 2')] },
  { id: 'fc', title: 'Characters', kind: 'folder', role: 'characters', children: [] },
  { id: 'fn', title: 'Notes', kind: 'folder', role: 'notes', children: [] },
];
const titleField = () => screen.getByRole('textbox', { name: t('editor.title') }) as HTMLTextAreaElement;

// A core that keeps what it is told, so a new or renamed item reads back as it would on disk.
async function setup(over: Record<string, (args: any) => unknown> = {}, start: Partial<OpenedProject> = {}) {
  const tree = roleTree();
  const items: Record<string, { title: string; itemType: string; profileKind?: string }> =
    { d1: { title: 'Chapter 1', itemType: 'document' }, d2: { title: 'Chapter 2', itemType: 'document' } };
  const add = (args: any, itemType: 'note' | 'profile') => {
    const id = `n${Object.keys(items).length}`;
    items[id] = { title: args.title, itemType, profileKind: args.profileKind };
    tree.find((f) => f.id === args.folder)!.children.push({ id, title: args.title, kind: 'document', children: [], itemType, profileKind: args.profileKind });
    return id;
  };
  const calls = mock({
    create_note: (a) => add(a, 'note'),
    create_profile: (a) => add(a, 'profile'),
    read_document: (a) => ({ ...items[a.id], body: `Body of ${a.id}` }),
    rename_node: (a) => {
      items[a.id].title = a.title;
      for (const f of tree) for (const n of f.children) if (n.id === a.id) n.title = a.title;
      return null;
    },
    ...over,
  }, () => structuredClone(tree));
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: structuredClone(tree), ...start })} onBack={vi.fn()} />);
  if (start.firstDocument !== null) await screen.findByRole('heading', { name: 'Chapter 1' });
  return { calls, user };
}

it("+ Profile opens the kind menu with Character focused inside Characters; Enter makes and opens one", async () => {
  const { calls, user } = await setup();
  await user.click(item('Characters'));
  await user.click(screen.getByRole('button', { name: t('project.newProfile') }));
  expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Character', 'Place', 'Item']);
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Character' }));
  await user.keyboard('{Enter}');
  await waitFor(() => expect(document.activeElement).toBe(titleField()));
  expect(sent(calls, 'create_profile')[0].args).toEqual({ project: 'p1', folder: 'fc', title: 'Untitled character', profileKind: 'character' });
  expect(sent(calls, 'read_document').slice(-1)[0].args.id).toBe('n2');
  expect(item('Untitled character').getAttribute('aria-selected')).toBe('true');
  expect(document.querySelector('.kind-line')!.textContent).toBe('Character');
});

it('Escape closes the menu and focus returns to the Profile button; a second click closes it too', async () => {
  const { user } = await setup();
  const button = screen.getByRole('button', { name: t('project.newProfile') });
  await user.click(button);
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Place' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(button);
  await user.click(button);
  await user.click(button);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('+ Note sends create_note to the notes folder and focuses the title with its text selected', async () => {
  const { calls, user } = await setup({}, { firstDocument: null });
  await user.click(screen.getByRole('button', { name: t('project.newNote') }));
  await waitFor(() => expect(document.activeElement).toBe(titleField()));
  expect(sent(calls, 'create_note')[0].args).toEqual({ project: 'p1', folder: 'fn', title: 'Untitled note' });
  expect([titleField().selectionStart, titleField().selectionEnd]).toEqual([0, 'Untitled note'.length]);
});

it('title field: Enter commits rename_node and moves to the body; a blank title sends nothing', async () => {
  const { calls, user } = await setup();
  await user.clear(titleField());
  await user.keyboard('{Enter}');
  expect(titleField().value).toBe('Chapter 1');
  expect(sent(calls, 'rename_node')).toHaveLength(0);
  await user.clear(titleField());
  await user.type(titleField(), 'The Pier{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'The Pier' }));
  await waitFor(() => expect(item('The Pier')).toBeTruthy());
  expect(sent(calls, 'rename_node').map((c) => c.args)).toEqual([{ project: 'p1', id: 'd1', title: 'The Pier' }]);
});

it('an uncommitted title goes to the item it belongs to when another item is opened', async () => {
  const { calls, user } = await setup();
  await user.clear(titleField());
  await user.type(titleField(), 'First');
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Chapter 2' });
  expect(sent(calls, 'rename_node').map((c) => c.args)).toEqual([{ project: 'p1', id: 'd1', title: 'First' }]);
});

it('a dirty title and + Note both happen', async () => {
  const { calls, user } = await setup();
  await user.type(titleField(), ' bis');
  await user.click(screen.getByRole('button', { name: t('project.newNote') }));
  await screen.findByRole('heading', { name: 'Untitled note' });
  expect(sent(calls, 'rename_node')[0].args.id).toBe('d1');
  expect(sent(calls, 'create_note')).toHaveLength(1);
});

it('a failed title rename shows the error, restores the title and does not lose the switch', async () => {
  const { user } = await setup({ rename_node: () => Promise.reject({ code: 'io', detail: 'locked' }) });
  await user.type(titleField(), ' bis{Enter}');
  await waitFor(() => expect(titleField().value).toBe('Chapter 1'));
  expect(screen.getByRole('alert')).toBeTruthy();
  await user.type(titleField(), ' ter');
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Chapter 2' });
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('unsaved body text survives a title rename and is saved', async () => {
  const { calls, user } = await setup();
  await user.type(bodyBox(), 'XYZ');
  await user.type(titleField(), ' bis{Enter}');
  await waitFor(() => expect(item('Chapter 1 bis')).toBeTruthy());
  expect(bodyBox().textContent).toContain('XYZ');
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Chapter 2' });
  expect(sent(calls, 'save_document')[0].args.body).toContain('XYZ');
});

it('closing the window commits the title first', async () => {
  const { calls, user } = await setup();
  await user.type(titleField(), ' bis');
  await act(async () => { await win.handler!({ preventDefault: () => {} }); });
  expect(sent(calls, 'rename_node')).toHaveLength(1);
  expect(win.destroy).toHaveBeenCalled();
});

it('renaming in the tree updates the sheet title', async () => {
  const { user } = await setup();
  item('Chapter 1').focus();
  await user.keyboard('{F2}Harbour{Enter}');
  await waitFor(() => expect(titleField().value).toBe('Harbour'));
});

it('folder context menu offers New note, New character, New place, New item', async () => {
  const { calls, user } = await setup();
  await user.pointer({ keys: '[MouseRight]', target: item('Characters') });
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent).slice(0, 5))
    .toEqual(['Rename', 'New note', 'New character', 'New place', 'New item']);
  await user.click(screen.getByRole('menuitem', { name: 'New item' }));
  await screen.findByRole('heading', { name: 'Untitled item' });
  expect(sent(calls, 'create_profile')[0].args).toEqual({ project: 'p1', folder: 'fc', title: 'Untitled item', profileKind: 'item' });
  await user.pointer({ keys: '[MouseRight]', target: item('Chapter 1') });
  expect(screen.queryByRole('menuitem', { name: 'New note' })).toBeNull();
});

it('Back stops once when a title rename failed, so the error is not lost with the screen', async () => {
  const { calls, user } = await setup({ rename_node: () => Promise.reject({ code: 'io', detail: 'locked' }) });
  const back = screen.getByRole('button', { name: t('project.back') });
  await user.type(titleField(), ' bis');
  await user.click(back);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(sent(calls, 'close_project')).toHaveLength(0);
  await user.click(back);
  await waitFor(() => expect(sent(calls, 'close_project')).toHaveLength(1));
});

it('closing the window stops once when a title rename failed', async () => {
  const { user } = await setup({ rename_node: () => Promise.reject({ code: 'io', detail: 'locked' }) });
  await user.type(titleField(), ' bis');
  await act(async () => { await win.handler!({ preventDefault: () => {} }); });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(win.destroy).not.toHaveBeenCalled();
  await calmly(closeWindow);
  expect(win.destroy).toHaveBeenCalled();
});

it('a tree action waits for a title rename that is still on its way', async () => {
  let finish = () => {};
  const { calls, user } = await setup({ rename_node: () => new Promise<null>((r) => { finish = () => r(null); }) });
  await user.type(titleField(), ' bis');
  await user.click(screen.getByRole('button', { name: t('project.newFolder') }));
  expect(sent(calls, 'create_folder')).toHaveLength(0);
  await act(async () => finish());
  await waitFor(() => expect(sent(calls, 'create_folder')).toHaveLength(1));
});

// rename_node calls that stay pending until the test settles them.
function heldRenames() {
  const jobs: { ok: () => void; fail: () => void }[] = [];
  const rename_node = () => new Promise<null>((ok, no) => jobs.push({ ok: () => ok(null), fail: () => no({ code: 'io', detail: '' }) }));
  return { jobs, rename_node };
}

it('renames run one at a time, and a switch waits for both, even when the first fails', async () => {
  const { jobs, rename_node } = heldRenames();
  const { calls, user } = await setup({ rename_node });
  await user.type(titleField(), ' a{Enter}');
  await user.type(titleField(), ' b');
  await user.click(item('Chapter 2'));
  expect(sent(calls, 'rename_node')).toHaveLength(1); // the second waits its turn
  await act(async () => jobs[0].fail());
  await waitFor(() => expect(sent(calls, 'rename_node')).toHaveLength(2));
  expect(sent(calls, 'read_document').filter((c) => c.args.id === 'd2')).toHaveLength(0);
  await act(async () => jobs[1].ok());
  await screen.findByRole('heading', { name: 'Chapter 2' });
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['Chapter 1 a', 'Chapter 1 a b']);
});

// Reads after the first stay pending, as a slow disk would leave them, and then answer with what was on disk when asked.
function slowReread() {
  const release: (() => void)[] = [];
  let reads = 0;
  const read_document = () => {
    const old = { title: 'Chapter 1', itemType: 'document', body: 'Body of d1' };
    return reads++ === 0 ? old : new Promise((r) => release.push(() => r(old)));
  };
  return { release, read_document };
}

it('clicking the open item never puts an older body over newer text', async () => {
  const { release, read_document } = slowReread();
  const { user } = await setup({ read_document });
  await user.click(item('Chapter 1'));
  await user.type(bodyBox(), 'XYZ');
  await act(async () => { release.forEach((r) => r()); });
  expect(bodyBox().textContent).toContain('XYZ');
});

it('clicking the open item never puts an older title over a newer one', async () => {
  const { release, read_document } = slowReread();
  const { user } = await setup({ read_document });
  await user.click(item('Chapter 1'));
  await user.type(titleField(), ' bis{Enter}');
  await waitFor(() => expect(item('Chapter 1 bis')).toBeTruthy());
  await act(async () => { release.forEach((r) => r()); });
  expect(titleField().value).toBe('Chapter 1 bis');
});

it('+ Note straight after opening a project goes to Notes', async () => {
  const { calls, user } = await setup();
  await user.click(screen.getByRole('button', { name: t('project.newNote') }));
  await screen.findByRole('heading', { name: 'Untitled note' });
  expect(sent(calls, 'create_note')[0].args.folder).toBe('fn');
});

it('a new note opens Notes if it was closed', async () => {
  const { calls, user } = await setup();
  await user.click(item('Notes')); // collapses it
  await user.click(item('Chapter 1'));
  await user.click(screen.getByRole('button', { name: t('project.newNote') }));
  await screen.findByRole('heading', { name: 'Untitled note' });
  expect(sent(calls, 'create_note')[0].args.folder).toBe('fn');
  expect(item('Untitled note')).toBeTruthy();
});

it('the open item decides the folder, not a row the arrows passed over', async () => {
  const tree = roleTree();
  tree[1].children.push({ id: 'fv', title: 'Villains', kind: 'folder', children: [doc('v1', 'Vic')] });
  const calls = mock({ create_profile: () => 'n9' }, () => structuredClone(tree));
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: structuredClone(tree), firstDocument: 'v1' })} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title v1' });
  item('Vic').focus();
  await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}'); // onto Chapter 2, without opening it
  expect(item('Chapter 2').getAttribute('aria-selected')).toBe('true');
  await user.click(screen.getByRole('button', { name: t('project.newProfile') }));
  await user.click(screen.getByRole('menuitem', { name: 'Character' }));
  await waitFor(() => expect(sent(calls, 'create_profile')[0]?.args.folder).toBe('fv'));
});

// --- Profile facts ---

const noNames = { first: null, surname: null, full: null, other: [] as string[] };
const profile = (title: string, first: string | null = null) => ({
  title, body: 'About her.', itemType: 'profile', profileKind: 'character',
  facts: { names: { ...noNames, first }, fields: [{ label: 'Age', value: '' }, { label: 'Occupation', value: '' }], editable: true },
});
// d1 is a character, everything else a plain document.
async function setupProfile(over: Record<string, (args: any) => unknown> = {}, first: string | null = null, title = 'Untitled character') {
  const state = { title, first };
  const calls = mock({
    read_document: (a) => (a.id === 'd1' ? profile(state.title, state.first) : { title: `Title ${a.id}`, body: `Body of ${a.id}` }),
    rename_node: (a) => { if (a.id === 'd1') state.title = a.title; return null; },
    ...over,
  });
  const user = userEvent.setup();
  const view = render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: title });
  return { calls, user, state, view };
}
const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const prose = () => document.querySelector<HTMLElement>('.ProseMirror')!;
const order = (calls: { cmd: string; args: any }[]) =>
  calls.filter((c) => ['save_profile_facts', 'save_document', 'rename_node', 'read_document'].includes(c.cmd))
    .map((c) => `${c.cmd}:${c.args.id}`).slice(1); // drop the first read

it('editing the first name of an untitled character renames it', async () => {
  const { calls, user } = await setupProfile();
  await user.type(field('First name'), 'Ana');
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(sent(calls, 'rename_node').map((c) => c.args)).toEqual([{ project: 'p1', id: 'd1', title: 'Ana' }]);
  expect(order(calls)).toEqual(['save_profile_facts:d1', 'rename_node:d1', 'read_document:d2']);
});

// Holds rename_node until done() is called.
async function heldRename() {
  const held = { done: () => {} };
  const setupResult = await setupProfile({ rename_node: () => new Promise<void>((r) => { held.done = r; }) });
  await setupResult.user.type(field('First name'), 'Ana');
  return { ...setupResult, held };
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

it('the next item is not read until a rename started by the flush is done', async () => {
  const { calls, user, held } = await heldRename();
  await user.click(item('Chapter 2'));
  await waitFor(() => expect(sent(calls, 'rename_node')).toHaveLength(1));
  await settle();
  expect(sent(calls, 'read_document')).toHaveLength(1);
  await act(async () => { held.done(); });
  await screen.findByRole('heading', { name: 'Title d2' });
});

it('Back waits for a rename started by the flush', async () => {
  const { calls, user, held } = await heldRename();
  await user.click(screen.getByRole('button', { name: t('project.back') }));
  await waitFor(() => expect(sent(calls, 'rename_node')).toHaveLength(1));
  await settle();
  expect(sent(calls, 'close_project')).toEqual([]);
  await act(async () => { held.done(); });
  await waitFor(() => expect(sent(calls, 'close_project')).toHaveLength(1));
});

it('closing the window flushes the facts and waits for the rename they start', async () => {
  const { calls, held } = await heldRename();
  let closing!: Promise<void>;
  await act(async () => { closing = win.handler!({ preventDefault() {} }); });
  await waitFor(() => expect(sent(calls, 'rename_node')).toHaveLength(1));
  await settle();
  expect(sent(calls, 'save_profile_facts')).toHaveLength(1);
  expect(sent(calls, 'rename_node')[0].args.title).toBe('Ana');
  expect(win.destroy).not.toHaveBeenCalled();
  await act(async () => { held.done(); await closing; });
  expect(win.destroy).toHaveBeenCalled();
});

it('a title the writer typed but has not committed wins over the names', async () => {
  const { calls, user } = await setupProfile();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fireEvent.change(field('First name'), { target: { value: 'Ana' } });
  const title = field('Title');
  act(() => { title.focus(); });
  fireEvent.change(title, { target: { value: 'The keeper' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(sent(calls, 'save_profile_facts')).toHaveLength(1);
  expect(sent(calls, 'rename_node')).toEqual([]);
  expect(title.value).toBe('The keeper');
  vi.useRealTimers();
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['The keeper']);
});

it('a tree rename still on its way is not overwritten by the names', async () => {
  let done!: () => void;
  const { calls } = await setupProfile({ rename_node: () => new Promise<void>((r) => { done = r; }) });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fireEvent.change(field('First name'), { target: { value: 'Ana' } });
  act(() => { fireEvent.click(item('Chapter 1')); });
  fireEvent.keyDown(item('Chapter 1'), { key: 'F2' });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  const input = screen.getByRole('textbox', { name: t('project.renameLabel', { title: 'Chapter 1' }) });
  fireEvent.change(input, { target: { value: 'The keeper' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(sent(calls, 'save_profile_facts')).toHaveLength(1);
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['The keeper']);
  await act(async () => { done(); });
});

it('switching items flushes pending facts and body saves', async () => {
  const { calls, user } = await setupProfile({}, 'Ana', 'My own title');
  await user.type(field('Occupation'), 'Keeper');
  await user.click(prose());
  await user.keyboard('x');
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(order(calls)).toEqual(['save_profile_facts:d1', 'save_document:d1', 'read_document:d2']);
  expect(sent(calls, 'rename_node')).toEqual([]);
});

for (const [broken, label] of [['save_profile_facts', 'facts'], ['save_document', 'body']] as const) {
  it(`a failed ${label} save is not hidden by the other one succeeding, and keeps the item open`, async () => {
    const { calls, user } = await setupProfile({ [broken]: () => Promise.reject({ code: 'io', detail: 'locked' }) }, 'Ana', 'Mine');
    await user.type(field('Occupation'), 'Keeper');
    await user.click(prose());
    await user.keyboard('x');
    await user.click(item('Chapter 2'));
    await screen.findByRole('alert');
    expect(sent(calls, 'save_profile_facts')).not.toEqual([]);
    expect(sent(calls, 'save_document')).not.toEqual([]);
    expect(screen.queryByText(t('editor.saved'))).toBeNull();
    expect(sent(calls, 'read_document')).toHaveLength(1);
    expect(field('Occupation').value).toBe('Keeper');
  });
}

it('a re-read after a tree action keeps newer facts on screen and leaves focus alone', async () => {
  const { user } = await setupProfile({}, 'Ana', 'Mine');
  await user.type(field('Occupation'), 'Keeper');
  const input = field('Occupation');
  await act(async () => { await runCommand('project.newFolder'); });
  expect(field('Occupation')).toBe(input);
  expect(input.value).toBe('Keeper');
});

it('a facts-only edit gets the closing snapshot', async () => {
  const { calls, user } = await setupProfile({ take_snapshot: () => 's1' }, 'Ana', 'Mine');
  await user.type(field('Occupation'), 'Keeper');
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(sent(calls, 'take_snapshot').map((c) => c.args.kind)).toEqual([{ kind: 'close' }]);
});

it('restoring a snapshot shows the restored facts and saves nothing over them', async () => {
  let restored = false;
  const { calls, user } = await setupProfile({
    list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
    restore_snapshot: () => { restored = true; return null; },
    read_document: () => profile('Mine', restored ? 'Old' : 'Ana'),
  }, 'Ana', 'Mine');
  await user.type(field('First name'), 'x');
  await act(async () => { await runCommand('snapshot.list'); });
  await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
  await waitFor(() => expect(field('First name').value).toBe('Old'));
  await act(async () => { await win.handler!({ preventDefault() {} }); });
  const cmds = calls.map((c) => c.cmd);
  expect(cmds.lastIndexOf('save_profile_facts')).toBeLessThan(cmds.indexOf('restore_snapshot'));
});

it('the Undo notice restores a removed field, closes on the next edit and when the item changes', async () => {
  const { user } = await setupProfile({}, 'Ana', 'Mine');
  const remove = () => user.click(screen.getByRole('button', { name: 'Remove field Age' }));
  await remove();
  await user.keyboard('{Control>}z{/Control}');
  expect(field('Age')).toBeTruthy();
  expect(screen.queryByText(t('profile.fieldRemoved'))).toBeNull();
  await remove();
  await user.click(prose());
  await user.keyboard('x');
  expect(screen.queryByText(t('profile.fieldRemoved'))).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Remove field Occupation' }));
  expect(screen.getByText(t('profile.fieldRemoved'))).toBeTruthy();
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(screen.queryByText(t('profile.fieldRemoved'))).toBeNull();
});

it('a new character starts in First name', async () => {
  const { user } = await setup({
    read_document: () => profile('Untitled character'),
    create_profile: () => 'd1',
  }, { firstDocument: null });
  await user.click(screen.getByRole('button', { name: t('project.newProfile') }));
  await user.click(screen.getByRole('menuitem', { name: 'Character' }));
  await waitFor(() => expect(document.activeElement).toBe(screen.queryByRole('textbox', { name: 'First name' })));
});

// Every rename_node is held until release() lets the oldest one go.
async function closingWithHeldRename() {
  const waiting: (() => void)[] = [];
  const ctx = await setupProfile({ rename_node: () => new Promise<void>((r) => { waiting.push(r); }) });
  await ctx.user.type(field('First name'), 'Ana');
  let closing!: Promise<void>;
  await act(async () => { closing = win.handler!({ preventDefault() {} }); });
  await waitFor(() => expect(waiting).toHaveLength(1));
  const release = async () => {
    for (let i = 0; i < 5 && waiting.length; i++) { await act(async () => { waiting.shift()!(); }); await settle(); }
    await act(async () => { await closing; });
  };
  return { ...ctx, release };
}

it('a title typed while the window close waits for a rename is kept', async () => {
  const { calls, release } = await closingWithHeldRename();
  act(() => { field('Title').focus(); });
  fireEvent.change(field('Title'), { target: { value: 'The keeper' } });
  await release();
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['Ana', 'The keeper']);
  expect(win.destroy).toHaveBeenCalledOnce();
});

// A second title is committed while the first is still being saved; the next step must wait for both.
async function secondTitleWhileFirstSaves(ctx: { calls: { cmd: string; args: any }[]; jobs: { ok: () => void }[] }) {
  await waitFor(() => expect(ctx.jobs).toHaveLength(1));
  fireEvent.change(field('Title'), { target: { value: 'The keeper' } });
  fireEvent.keyDown(field('Title'), { key: 'Enter' });
  await act(async () => { ctx.jobs[0].ok(); });
  await settle();
  expect(sent(ctx.calls, 'rename_node').map((c) => c.args.title)).toEqual(['Ana', 'The keeper']);
}

it('the window waits for a second title committed while the first is being saved', async () => {
  const { jobs, rename_node } = heldRenames();
  const { calls, user } = await setupProfile({ rename_node });
  await user.type(field('First name'), 'Ana');
  const { closing } = await startClose();
  await secondTitleWhileFirstSaves({ calls, jobs });
  expect(win.destroy).not.toHaveBeenCalled();
  await act(async () => { jobs[1].ok(); await closing; });
  expect(win.destroy).toHaveBeenCalledOnce();
});

it('a move to the trash waits for a second title committed while the first is being saved', async () => {
  const { jobs, rename_node } = heldRenames();
  const { calls, user } = await setupProfile({ rename_node });
  await user.type(field('First name'), 'Ana');
  item('Chapter 1').focus();
  await user.keyboard('{Delete}');
  await secondTitleWhileFirstSaves({ calls, jobs });
  expect(sent(calls, 'trash_node')).toEqual([]);
  await act(async () => { jobs[1].ok(); });
  await waitFor(() => expect(sent(calls, 'trash_node')).toHaveLength(1));
});

it('another name typed while the window close waits for a rename is saved', async () => {
  const { calls, release } = await closingWithHeldRename();
  fireEvent.change(field('Other names'), { target: { value: 'Nita' } });
  await release();
  expect(sent(calls, 'save_profile_facts').map((c) => c.args.names.other)).toEqual([[], ['Nita']]);
  expect(win.destroy).toHaveBeenCalledOnce();
});

it('a rename that keeps failing does not hold Back for ever, and stops it once', async () => {
  const { calls, user } = await setupProfile({ rename_node: () => Promise.reject({ code: 'io', detail: 'locked' }) });
  await user.type(field('First name'), 'Ana');
  const back = () => user.click(screen.getByRole('button', { name: t('project.back') }));
  await back();
  await screen.findByRole('alert');
  await settle();
  expect(sent(calls, 'rename_node')).toHaveLength(1);
  expect(sent(calls, 'close_project')).toEqual([]);
  await back();
  await waitFor(() => expect(sent(calls, 'close_project')).toHaveLength(1));
});

const flushByClosing = () => act(async () => { await win.handler!({ preventDefault() {} }); });

it('a failed name-driven rename says which title, and the next names edit tries again', async () => {
  let fail = true;
  const { calls, user } = await setupProfile({ rename_node: () => (fail ? Promise.reject({ code: 'io', detail: 'locked' }) : null) }, 'Ana', 'Ana');
  await user.type(field('Surname'), 'Reis');
  await flushByClosing();
  const banner = await screen.findByRole('alert');
  expect(banner.textContent).toContain('Pulp couldn\'t change the title to \u201cAna Reis\u201d. Something went wrong: locked');
  fail = false;
  await user.type(field('Surname'), 'x');
  await flushByClosing();
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['Ana Reis', 'Ana Reisx']);
});

it('an item still called Untitled character follows its names, whatever they were', async () => {
  const { calls, user } = await setupProfile({}, 'Ana');
  await user.clear(field('First name'));
  await user.type(field('First name'), 'Bea');
  await flushByClosing();
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['Bea']);
});

it('a half-typed title that is escaped does not stop later following', async () => {
  const { calls, user } = await setupProfile({}, 'Ana', 'Ana');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fireEvent.change(field('Surname'), { target: { value: 'Reis' } });
  const title = field('Title');
  act(() => { title.focus(); });
  fireEvent.change(title, { target: { value: 'The k' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(sent(calls, 'rename_node')).toEqual([]);
  fireEvent.keyDown(title, { key: 'Escape' });
  vi.useRealTimers();
  await user.type(field('Surname'), 'x');
  await flushByClosing();
  expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['Ana Reisx']);
});

it('a slash in a name reaches rename_node unchanged', async () => {
  const { calls, user } = await setupProfile();
  await user.type(field('First name'), 'Ana/Bea');
  await flushByClosing();
  expect(sent(calls, 'rename_node')[0].args.title).toBe('Ana/Bea');
});

// --- Nothing typed while an item leaves the screen is dropped ---

// Which parts of the item on screen take typing: title, details, body.
const typable = () => ({
  title: !field('Title').readOnly,
  details: screen.queryByRole('textbox', { name: 'Occupation' }) ? !field('Occupation').readOnly : null,
  body: prose().getAttribute('contenteditable') === 'true',
});
const ALL_OPEN = { title: true, details: true, body: true };
const ALL_LOCKED = { title: false, details: false, body: false };

// The boxes on screen now that become read-only before they go.
function watchLocks() {
  const boxes = { title: field('Title'), details: field('Occupation'), body: prose() };
  const seen = new Set<string>();
  const note = (records: MutationRecord[]) => records.forEach((r) => {
    const el = r.target as HTMLElement;
    const locked = el.hasAttribute('readonly') || el.getAttribute('contenteditable') === 'false';
    for (const [name, box] of Object.entries(boxes)) if (box === el && locked) seen.add(name);
  });
  const watcher = new MutationObserver(note);
  Object.values(boxes).forEach((b) => watcher.observe(b, { attributes: true }));
  return () => { note(watcher.takeRecords()); watcher.disconnect(); return [...seen].sort(); };
}

it('opening another item locks the whole old one before it is replaced', async () => {
  const { user } = await setupProfile({}, 'Ana', 'Mine');
  const locked = watchLocks();
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(locked()).toEqual(['body', 'details', 'title']);
  expect(typable()).toEqual({ title: true, details: null, body: true });
});

it('opening the project trash locks the whole item before it goes; coming back it takes typing', async () => {
  const { user } = await setupProfile({}, 'Ana', 'Mine');
  const locked = watchLocks();
  await act(async () => { await runCommand('project.showTrash'); });
  expect(locked()).toEqual(['body', 'details', 'title']);
  await user.click(await screen.findByRole('button', { name: t('trash.backToProject') }));
  await screen.findByRole('heading', { name: 'Mine' });
  expect(typable()).toEqual(ALL_OPEN);
});

// trash_node waits until the test lets it end.
async function heldTrash(name: string, over: Record<string, (args: any) => unknown> = {}) {
  const held = { done: () => {}, fail: (_e: unknown) => {} };
  const ctx = await setupProfile({ trash_node: () => new Promise((r, j) => { held.done = () => r('e1'); held.fail = j; }), ...over }, 'Ana', 'Mine');
  item(name).focus();
  await ctx.user.keyboard('{Delete}');
  await waitFor(() => expect(sent(ctx.calls, 'trash_node')).toHaveLength(1));
  return { ...ctx, held };
}

for (const name of ['Chapter 1', 'Manuscript']) {
  it(`moving the open item to the trash (${name}) locks it; a failure gives it back`, async () => {
    const { calls, user, held } = await heldTrash(name);
    expect(typable()).toEqual(ALL_LOCKED);
    await act(async () => { held.fail({ code: 'Locked', detail: '' }); });
    expect((await screen.findByRole('alert')).textContent).toContain(t('error.Locked'));
    expect(typable()).toEqual(ALL_OPEN);
    await user.type(field('Occupation'), 'Keeper');
    await user.click(item('Chapter 2'));
    await screen.findByRole('heading', { name: 'Title d2' });
    expect(sent(calls, 'save_profile_facts')).toHaveLength(1);
  });
}

it('a failed move to the trash does not unlock the old text a failed restore left on screen', async () => {
  let restored = false;
  let failRead = false;
  const { calls, user } = await setupProfile({
    list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
    restore_snapshot: () => { restored = failRead = true; return null; },
    read_document: () => {
      if (failRead) { failRead = false; throw { code: 'Locked', detail: '' }; }
      return profile('Mine', restored ? 'Old' : 'Ana');
    },
    trash_node: () => { throw { code: 'Locked', detail: '' }; },
  }, 'Ana', 'Mine');
  await act(async () => { await runCommand('snapshot.list'); });
  await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
  await screen.findByRole('alert');
  expect(typable()).toEqual(ALL_LOCKED);
  item('Chapter 1').focus();
  await user.keyboard('{Delete}');
  await waitFor(() => expect(sent(calls, 'trash_node')).toHaveLength(1));
  await settle();
  expect(typable()).toEqual(ALL_LOCKED);
  await user.click(item('Chapter 1'));
  await waitFor(() => expect(field('First name').value).toBe('Old'));
  expect(typable()).toEqual(ALL_OPEN);
});

it('moving another item to the trash leaves the open one editable', async () => {
  const { held } = await heldTrash('Chapter 2');
  expect(typable()).toEqual(ALL_OPEN);
  await act(async () => { held.done(); });
  expect(typable()).toEqual(ALL_OPEN);
});

it('a trashed item goes from the screen even when the tree cannot be read again', async () => {
  const { held } = await heldTrash('Chapter 1', { project_tree: () => Promise.reject({ code: 'Locked', detail: '' }) });
  await act(async () => { held.done(); });
  expect((await screen.findByRole('alert')).textContent).toContain(t('error.Locked'));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: t('project.showAgain') })).toBeNull();
});

// --- Closing the window while another item is on its way to the screen ---

// The window is asked to close; done() says whether the close has finished.
async function startClose() {
  await waitFor(() => expect(win.handler).not.toBeNull());
  let finished = false;
  let closing!: Promise<void>;
  await act(async () => { closing = win.handler!({ preventDefault() {} }).then(() => { finished = true; }); });
  return { closing, done: () => finished };
}
// destroy() waits, as the real window may live on for a moment.
function heldDestroy() {
  const held = { fail: () => {} };
  win.destroy.mockImplementation(() => new Promise<void>((_, j) => { held.fail = () => j({ code: 'Locked', detail: '' }); }));
  return held;
}
const D2_LOCKED = { title: false, details: null, body: false };
const D2_OPEN = { title: true, details: null, body: true };

// d1 is on screen and d2's text waits until ready().
async function openingD2(over: Record<string, (args: any) => unknown> = {}) {
  const held = { ready: () => {} };
  const ctx = await setupProfile({
    read_document: (a) => (a.id === 'd1' ? profile('Mine', 'Ana')
      : new Promise((r) => { held.ready = () => r({ title: 'Title d2', body: 'Body of d2' }); })),
    ...over,
  }, 'Ana', 'Mine');
  await ctx.user.click(item('Chapter 2'));
  await waitFor(() => expect(sent(ctx.calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(true));
  return { ...ctx, ready: () => act(async () => { held.ready(); }) };
}

async function carriesOnInD2(calls: { cmd: string; args: any }[], user: ReturnType<typeof userEvent.setup>) {
  expect(screen.getByRole('heading', { name: 'Title d2' })).toBeTruthy();
  expect(typable()).toEqual(D2_OPEN);
  await user.click(prose());
  await user.keyboard('x');
  win.destroy.mockImplementation(async () => {});
  await flushByClosing();
  const last = sent(calls, 'save_document').slice(-1)[0].args;
  expect(last.id).toBe('d2');
  expect(last.body).toContain('x');
}

it('an item that arrives while the window closes takes no typing; if the window stays, it does', async () => {
  const destroy = heldDestroy();
  const { calls, user, ready } = await openingD2();
  const { closing } = await startClose();
  expect(win.destroy).toHaveBeenCalledTimes(1); // a read that never ends does not hold the close
  expect(typable()).toEqual(ALL_LOCKED);
  await ready();
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(typable()).toEqual(D2_LOCKED);
  await act(async () => { destroy.fail(); await closing; });
  await carriesOnInD2(calls, user);
});

it('an item opened after the close began takes no typing until the window stays', async () => {
  const destroy = heldDestroy();
  const { calls, user } = await setupProfile({}, 'Ana', 'Mine');
  const { closing } = await startClose();
  await user.click(item('Chapter 2'));
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(typable()).toEqual(D2_LOCKED);
  await act(async () => { destroy.fail(); await closing; });
  await carriesOnInD2(calls, user);
});

it('an item that arrives during the closing snapshot takes no typing', async () => {
  const snapshots: (() => void)[] = [];
  const { user, ready } = await openingD2({ take_snapshot: () => new Promise<void>((r) => { snapshots.push(r); }) });
  await user.type(field('Occupation'), 'Keeper'); // while d2 loads, so the close has something to snapshot
  const { closing } = await startClose();
  await waitFor(() => expect(snapshots).toHaveLength(1));
  await ready();
  await screen.findByRole('heading', { name: 'Title d2' });
  expect(win.destroy).not.toHaveBeenCalled();
  expect(typable()).toEqual(D2_LOCKED);
  await act(async () => { snapshots[0](); await closing; });
  expect(win.destroy).toHaveBeenCalledTimes(1);
  expect(typable()).toEqual(D2_LOCKED);
});

it('a note made while the window closes takes no typing until the window stays', async () => {
  const destroy = heldDestroy();
  const { calls, user } = await setup();
  const { closing } = await startClose();
  await user.click(screen.getByRole('button', { name: t('project.newNote') }));
  await screen.findByRole('heading', { name: 'Untitled note' });
  expect(typable()).toEqual(D2_LOCKED);
  await act(async () => { destroy.fail(); await closing; });
  expect(typable()).toEqual(D2_OPEN);
  expect(sent(calls, 'create_note')).toHaveLength(1);
});

it('a restore that ends while the window closes takes no typing until the window stays', async () => {
  const destroy = heldDestroy();
  let restored!: () => void;
  const { user } = await setupProfile({
    list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
    restore_snapshot: () => new Promise<void>((r) => { restored = r; }),
  }, 'Ana', 'Mine');
  await act(async () => { await runCommand('snapshot.list'); });
  await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
  await waitFor(() => expect(restored).toBeTruthy());
  const { closing } = await startClose();
  await act(async () => { restored(); });
  await screen.findByText(t('snapshot.restored'));
  expect(typable()).toEqual(ALL_LOCKED);
  await act(async () => { destroy.fail(); await closing; });
  expect(typable()).toEqual(ALL_OPEN);
});

it('a close that fails does not unlock an item being moved to the trash, nor the other way round', async () => {
  const destroy = heldDestroy();
  const { held } = await heldTrash('Chapter 1');
  const first = await startClose();
  await act(async () => { destroy.fail(); await first.closing; });
  expect(typable()).toEqual(ALL_LOCKED); // still on its way to the trash
  const second = await startClose();
  await act(async () => { held.fail({ code: 'Locked', detail: '' }); });
  expect(typable()).toEqual(ALL_LOCKED); // the window is still going
  await act(async () => { destroy.fail(); await second.closing; });
  expect(typable()).toEqual(ALL_OPEN);
});

for (const [what, over] of [
  ['a failed save', { save_profile_facts: () => Promise.reject({ code: 'Locked', detail: '' }) }],
  ['a lost title', { rename_node: () => Promise.reject({ code: 'Locked', detail: '' }) }],
] as const) {
  it(`a close stopped by ${what} while another item opens leaves the item on screen editable`, async () => {
    const { ready } = await openingD2(over);
    fireEvent.change(field(what === 'a lost title' ? 'Title' : 'Occupation'), { target: { value: 'Keeper' } });
    const { done } = await startClose();
    await waitFor(() => expect(done()).toBe(true));
    expect(win.destroy).not.toHaveBeenCalled();
    expect(typable()).toEqual(ALL_OPEN);
    await ready();
    await settle();
    // Unsaved details keep d1 on screen; a title that was refused does not.
    expect(typable()).toEqual(what === 'a lost title' ? D2_OPEN : ALL_OPEN);
    if (what === 'a failed save') expect(field('Occupation').value).toBe('Keeper');
  });
}

it('quitting anyway after a failed save takes no more typing, and gives the item back if the window stays', async () => {
  const destroy = heldDestroy();
  const { user } = await setupProfile({ save_profile_facts: () => Promise.reject({ code: 'Locked', detail: '' }) }, 'Ana', 'Mine');
  await user.type(field('Occupation'), 'Keeper');
  await flushByClosing();
  expect(typable()).toEqual(ALL_OPEN);
  const { closing } = await calmly(startClose);
  expect(win.destroy).toHaveBeenCalledTimes(1);
  expect(typable()).toEqual(ALL_LOCKED);
  await act(async () => { destroy.fail(); await closing; });
  expect(typable()).toEqual(ALL_OPEN);
  expect(field('Occupation').value).toBe('Keeper');
});

// --- The instant between an item being ready and being drawn ---

// Lets go of what the screen waits for, then runs a command before React has drawn the result.
async function beforeTheRedraw(ready: () => void, command: string) {
  await act(async () => {
    ready();
    await new Promise((r) => setTimeout(r, 20)); // the action ends; act() keeps its redraw back
    void runCommand(command);
    await new Promise((r) => setTimeout(r, 20));
  });
}
const HOLD = () => new Promise<never>(() => {}); // never answers, so what is on screen stays to be looked at

for (const [what, command, cmd] of [['Back', 'nav.library', 'close_project'], ['the trash', 'project.trash', 'trash_node']] as const) {
  it(`${what}, asked for before a newly opened item is drawn, locks the new item`, async () => {
    const held = { ready: () => {} };
    const { calls, user } = await setupProfile({
      read_document: (a) => (a.id === 'd1' ? profile('Mine', 'Ana')
        : new Promise((r) => { held.ready = () => r({ title: 'Title d2', body: 'Body of d2' }); })),
      [cmd]: HOLD,
    }, 'Ana', 'Mine');
    await user.click(item('Chapter 2'));
    await waitFor(() => expect(sent(calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(true));
    await beforeTheRedraw(() => held.ready(), command);
    expect(sent(calls, cmd)).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Title d2' })).toBeTruthy();
    expect(typable()).toEqual(D2_LOCKED);
  });

  it(`${what}, asked for before a restored item is drawn, locks the restored item`, async () => {
    const held = { ready: () => {} };
    let restored = false;
    const { calls, user } = await setupProfile({
      list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
      restore_snapshot: () => { restored = true; return null; },
      read_document: () => (restored ? new Promise((r) => { held.ready = () => r(profile('Mine', 'Old')); }) : profile('Mine', 'Ana')),
      [cmd]: HOLD,
    }, 'Ana', 'Mine');
    await act(async () => { await runCommand('snapshot.list'); });
    await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
    await waitFor(() => expect(sent(calls, 'read_document')).toHaveLength(2));
    await beforeTheRedraw(() => held.ready(), command);
    expect(sent(calls, cmd)).toHaveLength(1);
    expect(field('First name').value).toBe('Old');
    expect(typable()).toEqual(ALL_LOCKED);
  });

  it(`${what}, asked for before the item is drawn again after the trash screen, locks it`, async () => {
    const held = { ready: () => {}, on: false };
    const { calls, user } = await setupProfile({
      read_document: () => (held.on ? new Promise((r) => { held.ready = () => r(profile('Mine', 'Ana')); }) : profile('Mine', 'Ana')),
      [cmd]: HOLD,
    }, 'Ana', 'Mine');
    await act(async () => { await runCommand('project.showTrash'); });
    held.on = true;
    await user.click(await screen.findByRole('button', { name: t('trash.backToProject') }));
    await waitFor(() => expect(sent(calls, 'read_document')).toHaveLength(2));
    await beforeTheRedraw(() => held.ready(), command);
    expect(sent(calls, cmd)).toHaveLength(1);
    expect(typable()).toEqual(ALL_LOCKED);
  });
}

// --- An action that fails takes back only its own lock ---

type User = ReturnType<typeof userEvent.setup>;
const restoreFirst = async (user: User) => {
  await act(async () => { await runCommand('snapshot.list'); });
  await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
};
const pressBack = (user: User) => user.click(screen.getByRole('button', { name: t('project.back') }));

for (const [what, cmd, tryIt] of [
  ['Back whose snapshot fails', 'take_snapshot', pressBack],
  ['Back whose close fails', 'close_project', pressBack],
  ['restore that fails', 'restore_snapshot', restoreFirst],
] as const) {
  const start = async () => {
    const failing = new Set<string>();
    const refuse = (name: string, answer: () => unknown = () => null) => () => {
      if (failing.has(name)) throw { code: 'Locked', detail: '' };
      return answer();
    };
    let restored = false;
    const ctx = await setupProfile({
      list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
      take_snapshot: refuse('take_snapshot'),
      close_project: refuse('close_project'),
      restore_snapshot: refuse('restore_snapshot', () => { restored = true; return null; }),
      read_document: refuse('read_document', () => profile('Mine', restored ? 'Old' : 'Ana')),
    }, 'Ana', 'Mine');
    await ctx.user.type(field('Occupation'), 'x'); // gives Back something to snapshot
    const fail = async () => {
      const before = sent(ctx.calls, cmd).length;
      failing.add(cmd);
      await tryIt(ctx.user);
      await waitFor(() => expect(sent(ctx.calls, cmd)).toHaveLength(before + 1));
      await settle();
    };
    return { ...ctx, failing, fail };
  };

  it(`a ${what} gives an ordinary item back`, async () => {
    const { fail } = await start();
    await fail();
    expect(typable()).toEqual(ALL_OPEN);
  });

  it(`a ${what} does not unlock the old text a failed re-read left on screen`, async () => {
    const { user, failing, fail } = await start();
    failing.add('read_document');
    await restoreFirst(user);
    await screen.findByRole('alert');
    expect(typable()).toEqual(ALL_LOCKED);
    await fail();
    expect(typable()).toEqual(ALL_LOCKED);
    failing.clear();
    await user.click(item('Chapter 1')); // never locked for good
    await waitFor(() => expect(field('First name').value).toBe('Old'));
    expect(typable()).toEqual(ALL_OPEN);
  });
}

// Links. A link's address needs a real ID, so these trees have one.
const TOMAS = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const linkTree = (): TreeNode[] => [
  { id: 'f1', title: 'Manuscript', kind: 'folder', children: [doc('d1', 'Chapter 1')] },
  { id: 'f2', title: 'Characters', kind: 'folder', children: [{ ...doc(TOMAS, 'Tomás Reis'), itemType: 'profile', profileKind: 'character' }] },
];
const linkBody = `[Tomás](pulp:${TOMAS}) left. [Tides](HTTPS://tides.example/a?b=1&copy=2)`;
const readLinked = ({ id }: { id: string }) => ({ title: `Title ${id}`, body: id === 'd1' ? linkBody : 'Body of the profile' });
const links = () => bodyBox().querySelectorAll('a');

it('moving the target to the trash shows the link as broken, and restoring mends it', async () => {
  let trashed = false;
  const tree = () => (trashed ? linkTree().map((f) => ({ ...f, children: f.children.filter((n) => n.id !== TOMAS) })) : linkTree());
  const calls = mock({
    read_document: readLinked,
    trash_node: () => { trashed = true; return 't1'; },
    restore_trash_entry: () => { trashed = false; return null; },
    list_project_trash: () => (trashed ? [{ entryId: 't1', title: 'Tomás Reis', isFolder: false, itemCount: 1, from: 'Characters', deletedAt: '2026-12-26T10:00:00Z' }] : []),
  }, tree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tomás');
  expect(document.querySelector('.link-broken')).toBeNull();
  await user.click(screen.getByRole('treeitem', { name: /Tomás Reis/ }));
  await screen.findByText('Body of the profile');
  await user.click(item('Chapter 1'));
  await screen.findByText('Tomás');
  act(() => item('Chapter 1').focus());
  await user.keyboard('{ArrowDown}{ArrowDown}');
  await act(async () => { await runCommand('project.trash'); });
  expect(sent(calls, 'trash_node').map((c) => c.args.id)).toEqual([TOMAS]);
  await waitFor(() => expect(document.querySelector('.link-broken')?.textContent).toBe('Tomás'));
  await act(async () => { await runCommand('project.showTrash'); });
  await user.click(await screen.findByRole('button', { name: /^Restore/ }));
  await user.click(screen.getByRole('button', { name: '‹ Back to project' }));
  await screen.findByText('Tomás');
  expect(document.querySelector('.link-broken')).toBeNull();
  expect(sent(calls, 'save_document')).toEqual([]);
});

// The side panel.
const panel = () => screen.queryByRole('complementary', { name: 'Side panel' });
const ctrl = async (key: string) => { await act(async () => { handleShortcut(new KeyboardEvent('keydown', { key, ctrlKey: true })); }); };
const noPanel = { project_view: () => ({ panelOpen: false, recent: [] }), links_to: () => [] };
const selected = () => window.getSelection()!.toString();
/** Links here for whatever is open: one sentence in the profile. */
const linksFrom = (block: string, words: string, nth = 0) => () => {
  const start = block.indexOf(words);
  return [{ id: TOMAS, titleMarks: [], hitCount: 1, blocks: [block], hits: [{ kind: 'body', text: block, marks: [[start, start + words.length]], place: { block: 0, nth, start, end: start + words.length } }] }];
};

it('following a link shows its item beside the text, which is saved first and stays as it was', async () => {
  const calls = mock({ ...noPanel, read_document: readLinked }, linkTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tomás');
  await user.type(bodyBox(), '!');
  await waitFor(() => expect(bodyBox().textContent).toContain('!'));
  const { textContent } = bodyBox();
  await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
  expect(await within(panel()!).findByText('Body of the profile')).toBeTruthy();
  const order = calls.map((c) => c.cmd).filter((c) => c === 'save_document' || c === 'read_document');
  expect(order.slice(-2)).toEqual(['save_document', 'read_document']);
  expect(bodyBox().textContent).toBe(textContent);
  expect(screen.getByRole('heading', { name: 'Title d1' })).toBeTruthy();
  expect(item('Chapter 1').getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(bodyBox());
  expect(sent(calls, 'set_panel_open').map((c) => c.args)).toEqual([{ project: 'p1', open: true }]);
  expectDesignRules(document.body);
  await user.click(within(panel()!).getByRole('button', { name: 'Open' }));
  await waitFor(() => expect(within(bodyBox()).getByText('Body of the profile')).toBeTruthy());
  expect(document.activeElement).toBe(bodyBox());
  expect(within(panel()!).getByRole('heading', { name: 'Links here' })).toBeTruthy(); // another item: back to its links
});

it('a link stays put when the open text cannot be saved', async () => {
  const calls = mock({ read_document: readLinked, save_document: () => { throw { code: 'DiskFull', detail: '' }; } }, linkTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tomás');
  await user.type(bodyBox(), '!');
  await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
  await screen.findByRole('alert');
  expect(sent(calls, 'read_document').every((c) => c.args.id === 'd1')).toBe(true);
  expect(bodyBox().textContent).toContain('!');
});

it('a link that could not be followed does not give the cursor to a later item', async () => {
  let full = true;
  mock({ read_document: readLinked, save_document: () => { if (full) throw { code: 'DiskFull', detail: '' }; return null; } }, linkTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tomás');
  await user.type(bodyBox(), '!');
  await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
  await screen.findByRole('alert');
  full = false;
  act(() => (document.activeElement as HTMLElement).blur());
  const target = screen.getByRole('treeitem', { name: /Tomás Reis/ });
  await act(async () => { fireEvent.click(target); fireEvent.doubleClick(target); });
  await screen.findByText('Body of the profile');
  expect(document.activeElement).not.toBe(bodyBox());
});

it('a web link opens in the browser; a failure shows the error banner', async () => {
  mock({ read_document: readLinked }, linkTree);
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tides');
  opener.openUrl.mockClear();
  await act(async () => { fireEvent.click(links()[1], { ctrlKey: true }); });
  // The scheme in lower case: the opener's list of allowed addresses minds the case.
  expect(opener.openUrl.mock.calls).toEqual([['https://tides.example/a?b=1&copy=2']]);
  expect(screen.queryByRole('alert')).toBeNull();
  opener.openUrl.mockRejectedValueOnce('no browser');
  await act(async () => { fireEvent.click(links()[1], { ctrlKey: true }); });
  expect((await screen.findByRole('alert')).textContent).toContain('no browser');
});

it('Ctrl+K opens the card of the link at the cursor, and only while an item is open', async () => {
  mock({ read_document: readLinked }, linkTree);
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tomás');
  const command = listCommands().find((c) => c.id === 'editor.link')!;
  expect(command).toMatchObject({ label: 'command.link', shortcut: 'Ctrl+K' });
  expect(command.enabled!()).toBe(true);
  act(() => { fireEvent.click(links()[0]); });
  act(() => { handleShortcut(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })); });
  expect(screen.getByRole('dialog', { name: 'Link' }).contains(document.activeElement)).toBe(true);
  cleanup();
  mock({}, linkTree);
  render(<Project opened={opened({ tree: linkTree(), firstDocument: null })} onBack={vi.fn()} />);
  expect(listCommands().find((c) => c.id === 'editor.link')!.enabled!()).toBe(false);
});

// Making a link from the list.
const NEW_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB0';
const pickTree = (): TreeNode[] => [
  { id: 'f1', title: 'Manuscript', kind: 'folder', role: 'manuscript', children: [doc('d1', 'Chapter 1')] },
  { id: 'f2', title: 'Characters', kind: 'folder', role: 'characters', children: [{ ...doc(TOMAS, 'Tomás Reis'), itemType: 'profile', profileKind: 'character' }] },
  { id: 'f3', title: 'Notes', kind: 'folder', role: 'notes', children: [] },
];
const typeBrackets = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.click(bodyBox());
  await user.keyboard(`[[[[${text}`); // user-event reads `[[` as one bracket
};

it('an item made from the list goes to its usual folder and does not open', async () => {
  let made = false;
  const tree = () => pickTree().map((f) => (made && f.id === 'f2' ? { ...f, children: [...f.children, { ...doc(NEW_ID, 'Rui'), itemType: 'profile' as const, profileKind: 'character' }] } : f));
  const calls = mock({ create_profile: () => { made = true; return NEW_ID; }, project_entries: () => [], project_view: () => ({ panelOpen: false, recent: [] }) }, tree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: pickTree() })} onBack={vi.fn()} />);
  await screen.findByText('Body of d1');
  await user.click(item('Notes'));
  await typeBrackets(user, 'Rui');
  expect(bodyBox().textContent).toContain('[[Rui');
  await user.click(await screen.findByRole('option', { name: 'New character “Rui”' }));
  await waitFor(() => expect(bodyBox().querySelector('a')?.textContent).toBe('Rui'));
  expect(sent(calls, 'create_profile').map((c) => c.args)).toEqual([{ project: 'p1', folder: 'f2', title: 'Rui', profileKind: 'character' }]);
  expect(item('Rui')).toBeTruthy();
  expect(document.querySelector('.link-broken')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Title d1' })).toBeTruthy();
  expect(item('Notes').getAttribute('aria-selected')).toBe('true');
  expect(bodyBox().textContent).toBe('RuiBody of d1');
  expect(bodyBox().contains(document.activeElement)).toBe(true);
  expect(sent(calls, 'note_opened').map((c) => c.args.id)).toEqual(['d1']);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('an item that could not be made shows the error banner and leaves the text as typed', async () => {
  const calls = mock({ create_note: () => { throw { code: 'DiskFull', detail: '' }; }, project_entries: () => [], project_view: () => ({ panelOpen: false, recent: [] }) }, pickTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: pickTree() })} onBack={vi.fn()} />);
  await screen.findByText('Body of d1');
  await typeBrackets(user, 'Rui');
  await user.click(await screen.findByRole('option', { name: 'New note “Rui”' }));
  await screen.findByRole('alert');
  expect(sent(calls, 'create_note')[0].args.folder).toBe('f3');
  expect(bodyBox().textContent).toBe('[[RuiBody of d1');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('the link goes in when the item was made but the tree could not be read again', async () => {
  let made = false;
  mock({
    create_note: () => { made = true; return NEW_ID; }, project_entries: () => [], project_view: () => ({ panelOpen: false, recent: [] }),
    project_tree: () => { if (made) throw { code: 'Io', detail: '' }; return pickTree(); },
  });
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: pickTree() })} onBack={vi.fn()} />);
  await screen.findByText('Body of d1');
  await typeBrackets(user, 'Rui');
  await user.click(await screen.findByRole('option', { name: 'New note “Rui”' }));
  await waitFor(() => expect(bodyBox().querySelector('a')?.textContent).toBe('Rui'));
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('the list starts with the items opened last, without the open one or any that are gone, and finds other names', async () => {
  const calls = mock({
    read_document: readLinked,
    note_opened: () => { throw { code: 'Io', detail: '' }; }, // only the order depends on it
    project_entries: () => [{ id: TOMAS, names: ['Tozé'], headings: [] }],
    project_view: () => ({ panelOpen: false, recent: ['d1', 'gone', TOMAS] }),
  }, linkTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await screen.findByText('Tomás');
  expect(sent(calls, 'note_opened').map((c) => c.args)).toEqual([{ project: 'p1', id: 'd1' }]);
  await typeBrackets(user, '');
  expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Tomás ReisCharacters']);
  await user.keyboard('toze');
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Tomás ReisCharacters']);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('Ctrl+K in the text opens the box; from the title it does not', async () => {
  mock({ project_entries: () => [], project_view: () => ({ panelOpen: false, recent: [] }) }, pickTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: pickTree() })} onBack={vi.fn()} />);
  await screen.findByText('Body of d1');
  const ctrlK = () => act(() => { handleShortcut(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })); });
  await user.click(screen.getByRole('textbox', { name: 'Title' }));
  ctrlK();
  expect(screen.queryByRole('combobox')).toBeNull();
  await user.click(bodyBox());
  ctrlK();
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Link to' }));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(bodyBox());
});

it('Ctrl+\\ and the toolbar button show and hide the panel, and the project remembers it', async () => {
  const calls = mock({ ...noPanel, set_panel_open: () => { throw { code: 'Io', detail: '' }; } }); // remembering may fail
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  expect(listCommands().find((c) => c.id === 'panel.toggle')).toMatchObject({ label: 'panel.name', shortcut: 'Ctrl+\\' });
  const button = screen.getByRole('button', { name: 'Side panel' });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  await user.click(bodyBox());
  await ctrl('\\');
  expect(await within(panel()!).findByText('No links here yet.')).toBeTruthy();
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(bodyBox()); // carry on writing
  await user.click(within(panel()!).getByRole('button', { name: 'Close the side panel' }));
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(button);
  await user.click(button);
  expect(panel()).toBeTruthy();
  expect(sent(calls, 'set_panel_open').map((c) => c.args.open)).toEqual([true, false, true]);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('typing \\ with AltGr does not toggle the panel', async () => {
  mock(noPanel);
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  let handled = true;
  await act(async () => { handled = handleShortcut(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, altKey: true })); });
  expect(handled).toBe(false);
  expect(panel()).toBeNull();
});

it('a second Ctrl+\\ while the text is still being saved closes the panel', async () => {
  let saved!: () => void;
  mock({ ...noPanel, save_document: () => new Promise<void>((done) => { saved = done; }) });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.type(bodyBox(), '!');
  await ctrl('\\');
  await ctrl('\\');
  await act(async () => saved());
  expect(panel()).toBeNull();
});

it('a project opens with its panel as it was left', async () => {
  const calls = mock({ ...noPanel, project_view: () => ({ panelOpen: true, recent: [] }) });
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await waitFor(() => expect(panel()).toBeTruthy());
  expect(sent(calls, 'set_panel_open')).toEqual([]);
});

it('the panel cannot stop an item from opening', async () => {
  mock({ project_view: () => { throw { code: 'Io', detail: '' }; }, note_opened: () => { throw { code: 'Io', detail: '' }; }, links_to: () => new Promise(() => {}) });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await ctrl('\\');
  await user.click(item('Chapter 2'));
  expect(await screen.findByRole('heading', { name: 'Title d2' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

const beside = async (over: Record<string, (args: any) => unknown>) => {
  const calls = mock({ ...noPanel, project_view: () => ({ panelOpen: true, recent: [] }), read_document: readLinked, ...over }, linkTree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
  await waitFor(() => expect(panel()).toBeTruthy());
  return { calls, user };
};

it('choosing a sentence saves the open text and opens its item with those words selected', async () => {
  const { calls, user } = await beside({ links_to: linksFrom('Body of the profile', 'the') });
  const sentence = await within(panel()!).findByRole('button', { name: 'Body of the profile' });
  await user.type(bodyBox(), '!');
  await user.click(sentence);
  await waitFor(() => expect(within(bodyBox()).getByText('Body of the profile')).toBeTruthy());
  expect(selected()).toBe('the');
  expect(document.activeElement).toBe(bodyBox());
  expect(sent(calls, 'save_document').map((c) => c.args.id)).toEqual(['d1']);
  expect(screen.getByRole('treeitem', { name: /Tomás Reis/ }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(sent(calls, 'links_to').pop()!.args.id).toBe(TOMAS));
});

it('choosing a sentence of the open item selects the words without reading the item again', async () => {
  const { calls, user } = await beside({ links_to: () => [{ ...linksFrom('Tomás left. Tides', 'left')()[0], id: 'd1' }] });
  const sentence = await within(panel()!).findByRole('button', { name: 'Tomás left. Tides' });
  const reads = sent(calls, 'read_document').length;
  await user.click(sentence);
  await waitFor(() => expect(selected()).toBe('left'));
  expect(document.activeElement).toBe(bodyBox());
  expect(sent(calls, 'read_document')).toHaveLength(reads);
  expect(sent(calls, 'save_document')).toEqual([]);
});

it('a sentence that was edited since opens its item with nothing selected and no error', async () => {
  const { user } = await beside({ links_to: linksFrom('Body of the old profile', 'old') });
  const scroller = document.querySelector('.project-scroll')!;
  scroller.scrollTop = 300;
  await user.click(await within(panel()!).findByRole('button', { name: 'Body of the old profile' }));
  await waitFor(() => expect(within(bodyBox()).getByText('Body of the profile')).toBeTruthy());
  expect(selected()).toBe('');
  expect(scroller.scrollTop).toBe(0);
  expect(document.activeElement).toBe(bodyBox());
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a sentence stays put when the open text cannot be saved', async () => {
  const { calls, user } = await beside({ links_to: linksFrom('Body of the profile', 'the'), save_document: () => { throw { code: 'DiskFull', detail: '' }; } });
  const sentence = await within(panel()!).findByRole('button', { name: 'Body of the profile' });
  await user.type(bodyBox(), '!');
  await user.click(sentence);
  await screen.findByRole('alert');
  expect(bodyBox().textContent).toContain('!');
  expect(sent(calls, 'read_document').every((c) => c.args.id === 'd1')).toBe(true);
});

it('links are read again after a save, and reading them never saves', async () => {
  const { calls, user } = await beside({});
  await waitFor(() => expect(sent(calls, 'links_to')).not.toHaveLength(0));
  await act(async () => {});
  const before = sent(calls, 'links_to').length;
  await user.type(bodyBox(), '!');
  await waitFor(() => expect(sent(calls, 'links_to').length).toBeGreaterThan(before), { timeout: 4000 });
  await user.type(bodyBox(), '?');
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(sent(calls, 'save_document')).toHaveLength(1); // the next one keeps its two seconds
});

it('in Write the panel stays away until asked for, then lies over the page; Escape puts it away', async () => {
  const { calls, user } = await beside({});
  await user.click(screen.getByRole('button', { name: 'Write' }));
  expect(panel()).toBeNull();
  const over = () => screen.queryByRole('dialog', { name: 'Side panel' });
  expect(over()).toBeNull();
  await user.click(bodyBox());
  await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
  expect(await within(over()!).findByText('Body of the profile')).toBeTruthy();
  expect(over()!.contains(document.activeElement)).toBe(true);
  expect(document.querySelector('.drawer-scrim')).toBeNull();
  expectDesignRules(document.body);
  await user.keyboard('{Escape}');
  expect(over()).toBeNull();
  expect(document.activeElement).toBe(bodyBox());
  expect(sent(calls, 'set_panel_open')).toEqual([]); // only passing by
  await user.click(screen.getByRole('button', { name: 'Revise (Ctrl+E)' }));
  expect(panel()).toBeTruthy(); // as it was left
});

it('in a narrow window the panel is a drawer; choosing in it closes it and goes to the text', async () => {
  fakeNarrow(true);
  try {
    const calls = mock({ project_view: () => ({ panelOpen: true, recent: [] }), read_document: readLinked, links_to: linksFrom('Body of the profile', 'the') }, linkTree);
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
    await screen.findByText('Tomás');
    const drawer = () => screen.queryByRole('dialog', { name: 'Side panel' });
    expect(drawer()).toBeNull();
    const button = screen.getByRole('button', { name: 'Side panel' });
    await user.click(button);
    expect(drawer()!.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(drawer()).toBeNull();
    expect(document.activeElement).toBe(button);
    await user.click(button);
    await user.click(await screen.findByRole('button', { name: 'Body of the profile' }));
    await waitFor(() => expect(within(bodyBox()).getByText('Body of the profile')).toBeTruthy());
    expect(drawer()).toBeNull();
    expect(selected()).toBe('the');
    expect(document.activeElement).toBe(bodyBox());
    expect(sent(calls, 'set_panel_open')).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

it('Escape is layered in a window too tight for three columns: the path popover closes first, then the panel', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 1100px)', media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  try {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    const over = () => screen.queryByRole('dialog', { name: 'Side panel' });
    await user.click(screen.getByRole('button', { name: 'Side panel' }));
    expect(over()).toBeTruthy();
    await user.click(document.querySelector('.project-name')!);
    expect(document.querySelector('.path-pop')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(document.querySelector('.path-pop')).toBeNull();
    expect(over()).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(over()).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it('a choice made while another item loads is dropped, and does not take the highlight', async () => {
  let loaded!: () => void;
  const gate = new Promise<void>((done) => { loaded = done; });
  const tree = (): TreeNode[] => [
    { id: 'f1', title: 'Manuscript', kind: 'folder', children: [doc('d1', 'Chapter 1'), doc('d2', 'Chapter 2'), doc('d3', 'Chapter 3')] },
  ];
  mock({
    ...noPanel, project_view: () => ({ panelOpen: true, recent: [] }), links_to: () => [{ ...linksFrom('Here it is', 'it')()[0], id: 'd3' }],
    read_document: async ({ id }) => { if (id === 'd2') await gate; return { title: `Title ${id}`, body: 'Text' }; },
  }, tree);
  const user = userEvent.setup();
  render(<Project opened={opened({ tree: tree() })} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const sentence = await screen.findByRole('button', { name: 'Here it is' });
  const highlighted = () => screen.getAllByRole('treeitem', { selected: true }).map((n) => n.dataset.id);
  await user.click(item('Chapter 2'));
  expect(highlighted()).toEqual(['d2']);
  await user.click(item('Chapter 3'));
  expect(highlighted()).toEqual(['d2']);
  await user.click(sentence);
  expect(highlighted()).toEqual(['d2']);
  await act(async () => loaded());
  expect(await screen.findByRole('heading', { name: 'Title d2' })).toBeTruthy();
  expect(highlighted()).toEqual(['d2']);
  await user.click(item('Manuscript')); // a folder is only highlighted, as ever
  expect(highlighted()).toEqual(['f1']);
});

const found = () => [{ id: 'd2', titleMarks: [], hitCount: 1, blocks: ['Body of d2'], hits: [{ kind: 'body', text: 'Body of d2', marks: [[0, 4]], place: { block: 0, nth: 0, start: 0, end: 4 } }] }];
const searchBox = () => screen.getByRole('textbox', { name: t('search.label') }) as HTMLInputElement;
const glass = () => screen.getByRole('button', { name: t('search.label') });
const nav = () => document.querySelector<HTMLElement>('.project-nav')!;
const searchFor = async (user: ReturnType<typeof userEvent.setup>, words: string) => {
  await user.type(searchBox(), `${words}{Enter}`);
  return screen.findByRole('button', { name: 'Body of d2' });
};

it('search takes the tree’s place and gives it back, folded folders and focus as they were', async () => {
  mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(item('Part Two'));
  await user.keyboard('{ArrowLeft}');
  const folded = nav().querySelectorAll('[role="treeitem"]').length;
  await user.click(glass());
  expect(document.activeElement).toBe(searchBox());
  expect(nav().hidden).toBe(true);
  await user.click(screen.getByRole('button', { name: t('search.close') }));
  expect(nav().hidden).toBe(false);
  expect(nav().querySelectorAll('[role="treeitem"]')).toHaveLength(folded);
  expect(document.activeElement).toBe(glass());
});

it('Ctrl+Shift+F opens search, selects the words when open, and Escape returns to the text', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  const body = bodyBox();
  act(() => body.focus());
  await act(() => runCommand('search.open'));
  await user.type(searchBox(), 'ferry');
  await act(() => runCommand('search.open'));
  expect([searchBox().selectionStart, searchBox().selectionEnd]).toEqual([0, 5]);
  await user.keyboard('{F2}{Delete}');
  expect(sent(calls, 'trash_node')).toHaveLength(0);
  expect(screen.queryByRole('textbox', { name: /Chapter 1/ })).toBeNull();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('textbox', { name: t('search.label') })).toBeNull();
  expect(document.activeElement).toBe(body);
});

it('choosing a result opens the item and the list stays', async () => {
  const calls = mock({ search_project: found });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(glass());
  await user.click(await searchFor(user, 'body'));
  expect(await screen.findByRole('heading', { name: 'Title d2' })).toBeTruthy();
  expect(searchBox().value).toBe('body');
  expect(sent(calls, 'search_project')).toHaveLength(1);
});

it('a failed save shows its banner and the focus stays in the search box', async () => {
  const calls = mock({ search_project: found, save_document: () => { throw { code: 'Locked', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.type(bodyBox(), 'x');
  await user.click(glass());
  await searchFor(user, 'body');
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(document.querySelector('.editor-body')!.textContent).toContain('x');
  expect(sent(calls, 'search_project')).toHaveLength(1);
  expect(document.activeElement).toBe(searchBox());
});

it('a choice made while another item loads is ignored whole', async () => {
  let release: (v: unknown) => void = () => {};
  const calls = mock({
    search_project: found,
    read_document: (args: any) => (args.id === 'd3' ? new Promise((done) => { release = done; }) : { title: `Title ${args.id}`, body: `Body of ${args.id}` }),
  });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(item('Scene'));
  await user.click(glass());
  await user.click(await searchFor(user, 'body'));
  expect(sent(calls, 'read_document').filter((c) => c.args.id === 'd2')).toHaveLength(0);
  expect(nav().querySelector('[aria-selected="true"]')!.textContent).toContain('Scene');
  await act(async () => release({ title: 'Title d3', body: 'Body of d3' }));
});

it('narrow: search from the drawer closes back to it, one Escape at a time; a choice puts both away', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
  try {
    mock({ search_project: found });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    await user.click(screen.getByRole('button', { name: t('project.showTree') }));
    const drawer = screen.getByRole('dialog', { name: t('project.nav') });
    await user.click(within(drawer).getByRole('button', { name: t('search.label') }));
    expect(drawer.hidden).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: t('search.label') })).toBeNull();
    expect(drawer.hidden).toBe(false);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: t('project.nav') })).toBeNull();

    const bar = screen.getByRole('toolbar', { name: t('editor.toolbar') });
    await user.click(within(bar).getByRole('button', { name: t('search.label') }));
    await user.click(await searchFor(user, 'body'));
    expect(await screen.findByRole('heading', { name: 'Title d2' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: t('search.label') })).toBeNull(); // hidden, not gone
    await act(() => runCommand('search.open'));
    expect(searchBox().value).toBe('body');
  } finally {
    vi.unstubAllGlobals();
  }
});

const media = (matches: (query: string) => boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches(query), media: query, addEventListener() {}, removeEventListener() {} }));

it('a floating side panel, with its scrim, goes away when search opens beside it', async () => {
  media((query) => query.includes('1100'));
  try {
    mock({ links_to: () => [] });
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    await act(() => runCommand('panel.toggle'));
    await screen.findByRole('dialog', { name: t('panel.name') });
    await act(() => runCommand('search.open'));
    expect(screen.queryByRole('dialog', { name: t('panel.name') })).toBeNull();
    expect(document.activeElement).toBe(searchBox());
  } finally {
    vi.unstubAllGlobals();
  }
});

it('Write: a choice puts search away, and it comes back with its words', async () => {
  mock({ search_project: found });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await act(() => runCommand('editor.toggleMode'));
  await act(() => runCommand('search.open'));
  await user.click(await searchFor(user, 'body'));
  await waitFor(() => expect(bodyBox().textContent).toContain('Body of d2'));
  expect(screen.queryByRole('textbox', { name: t('search.label') })).toBeNull();
  await act(() => runCommand('search.open'));
  expect(searchBox().value).toBe('body');
});

it('Escape returns to the text when search was opened again from it', async () => {
  mock({ search_project: found });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(glass());
  await user.click(await searchFor(user, 'body'));
  await screen.findByRole('heading', { name: 'Title d2' });
  const body = document.querySelector<HTMLElement>('.editor-body .ProseMirror')!;
  act(() => body.focus());
  await act(() => runCommand('search.open'));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(body);
});

it('opening search does nothing while a dialog is open', async () => {
  mock({ list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }] });
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  for (const [command, label] of [['snapshot.save', 'snapshot.save'], ['snapshot.list', 'snapshot.list'], ['project.moveToFolder', null]] as const) {
    await act(() => runCommand(command));
    const dialog = await screen.findByRole('dialog', label ? undefined : {});
    const focused = document.activeElement;
    await act(() => runCommand('search.open'));
    expect(screen.queryByRole('textbox', { name: t('search.label') })).toBeNull();
    expect(document.activeElement).toBe(focused);
    fireEvent.click(within(dialog).getByRole('button', { name: label === 'snapshot.list' ? t('common.close') : t('common.cancel') }));
    await waitFor(() => expect(dialog.isConnected).toBe(false));
  }
  await act(() => runCommand('search.open'));
  expect(searchBox()).toBeTruthy();
});

it('choosing a sentence opens the item with the match selected', async () => {
  mock({ search_project: found });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await user.click(glass());
  await user.click(await searchFor(user, 'body'));
  await screen.findByRole('heading', { name: 'Title d2' });
  await waitFor(() => expect(window.getSelection()!.toString()).toBe('Body'));
});

it('a jump whose save fails leaves search over the page, with the focus', async () => {
  const calls = mock({ search_project: found, save_document: () => { throw { code: 'Locked', detail: '' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await act(() => runCommand('editor.toggleMode'));
  await user.type(bodyBox(), 'x');
  await act(() => runCommand('search.open'));
  const hit = await searchFor(user, 'body');
  await user.click(hit);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(sent(calls, 'read_document').filter((c) => c.args.id === 'd2')).toHaveLength(0);
  expect(searchBox().value).toBe('body');
  expect(document.activeElement).toBe(hit);
});

it('docked search is a search landmark', async () => {
  mock();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Title d1' });
  await act(() => runCommand('search.open'));
  expect(screen.getByRole('search', { name: t('search.label') })).toBeTruthy();
});

// Task 11: Write mode, narrow windows and phones.
const NARROW_Q = '(max-width: 720px)';
const TIGHT_Q = '(max-width: 1100px)';
/** matchMedia whose answers can be changed while the screen is up. */
function widths(...start: string[]) {
  let on = new Set(start);
  const subs = new Set<() => void>();
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() { return on.has(q); }, media: q,
    addEventListener: (_: string, f: () => void) => subs.add(f), removeEventListener: (_: string, f: () => void) => subs.delete(f),
  }));
  return (...next: string[]) => act(async () => { on = new Set(next); subs.forEach((f) => f()); });
}
/** `read_document` that holds one item back until released. */
function held(id: string) {
  let open!: () => void;
  const gate = new Promise<void>((done) => { open = done; });
  return {
    release: () => act(async () => open()),
    read_document: async (args: any) => {
      if (args.id === id) await gate;
      return { title: `Title ${args.id}`, body: `Body of ${args.id}` };
    },
  };
}
const sidePanel = () => screen.queryByRole('dialog', { name: t('panel.name') });
const treeDrawer = () => screen.queryByRole('dialog', { name: t('project.nav') });
const searchLayer = () => screen.queryByRole('textbox', { name: t('search.label') });
const barButton = (name: string) => within(screen.getByRole('toolbar', { name: t('editor.toolbar') })).getByRole('button', { name });
const shown = async (title = 'Title d1') => { await screen.findByRole('heading', { name: title }); };

/** The panel floating over a tight window, listing one sentence in d2. */
async function floatingPanel(over: Record<string, (args: any) => unknown>) {
  const calls = mock({ project_view: () => ({ panelOpen: false, recent: [] }), links_to: () => [{ ...linksFrom('Here it is', 'it')()[0], id: 'd2' }], ...over });
  const user = userEvent.setup();
  render(<Project opened={opened()} onBack={vi.fn()} />);
  await shown();
  await user.click(barButton(t('panel.name')));
  const sentence = await within(sidePanel()!).findByRole('button', { name: 'Here it is' });
  return { calls, user, sentence };
}

describe('Write, narrow windows and phones', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a floating panel stays, with the focus, when the chosen item cannot be opened', async () => {
    widths(TIGHT_Q);
    const { user, sentence } = await floatingPanel({ save_document: () => { throw { code: 'DiskFull', detail: '' }; } });
    await user.type(bodyBox(), '!');
    await user.click(sentence);
    await screen.findByRole('alert');
    expect(sidePanel()).toBeTruthy();
    expect(document.activeElement).toBe(sentence);
  });

  it('a panel opened again while the chosen item loads is left open', async () => {
    widths(TIGHT_Q);
    const slow = held('d2');
    const { user, sentence } = await floatingPanel({ read_document: slow.read_document });
    await user.click(sentence);
    await user.keyboard('{Escape}');
    await user.click(barButton(t('panel.name')));
    await slow.release();
    await shown('Title d2');
    expect(sidePanel()).toBeTruthy();
  });

  it('a choice that lands after the window has widened does not forget the panel is open', async () => {
    const resize = widths(TIGHT_Q);
    const slow = held('d2');
    const { calls, user, sentence } = await floatingPanel({ project_view: () => ({ panelOpen: true, recent: [] }), read_document: slow.read_document });
    await user.click(sentence);
    await resize();
    await slow.release();
    await shown('Title d2');
    expect(sent(calls, 'set_panel_open')).toEqual([]);
    expect(screen.getByRole('complementary', { name: t('panel.name') })).toBeTruthy();
  });

  it('search opened again while the chosen item loads is left open', async () => {
    const slow = held('d2');
    mock({ search_project: found, read_document: slow.read_document });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('search.open'));
    await user.click(await searchFor(user, 'body'));
    await user.keyboard('{Escape}');
    await act(() => runCommand('search.open'));
    await slow.release();
    await waitFor(() => expect(document.querySelector('.editor-body')!.textContent).toContain('Body of d2'));
    expect(searchLayer()).toBeTruthy();
  });

  it('search keeps its words when a command puts it away for the tree', async () => {
    mock({ search_project: found });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('search.open'));
    await searchFor(user, 'body');
    await act(() => runCommand('switcher.open'));
    await user.type(screen.getByRole('combobox'), '>rename');
    await user.keyboard('{Enter}');
    expect(searchLayer()).toBeNull();
    expect(nav().hidden).toBe(false);
    await user.keyboard('{Escape}');
    await act(() => runCommand('search.open'));
    expect(searchBox().value).toBe('body');
  });

  it('the tree keeps its folds through Write and through a change of width', async () => {
    const resize = widths();
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(item('Part Two'));
    await user.keyboard('{ArrowLeft}');
    const rows = () => screen.getAllByRole('treeitem').length;
    const folded = rows();
    await act(() => runCommand('editor.toggleMode'));
    expect(screen.queryByRole('tree')).toBeNull();
    await act(() => runCommand('editor.toggleMode'));
    expect(rows()).toBe(folded);
    await resize(NARROW_Q, TIGHT_Q);
    expect(screen.queryByRole('tree')).toBeNull();
    await user.click(barButton(t('project.showTree')));
    expect(rows()).toBe(folded);
  });

  it('the tree button puts away the floating panel and search', async () => {
    widths(NARROW_Q, TIGHT_Q);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(barButton(t('panel.name')));
    await user.click(barButton(t('project.showTree'))); // Tab and Enter reach it past the scrim, and jsdom lets a click through
    expect(treeDrawer()).toBeTruthy();
    expect(sidePanel()).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(barButton(t('search.label')));
    await user.click(barButton(t('project.showTree')));
    expect(treeDrawer()).toBeTruthy();
    expect(searchLayer()).toBeNull();
  });

  it('a link followed into the panel closes the tree drawer', async () => {
    widths(NARROW_Q, TIGHT_Q);
    mock({ read_document: readLinked, links_to: () => [] }, linkTree);
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
    await screen.findByText('Tomás');
    await user.click(barButton(t('project.showTree')));
    await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
    await waitFor(() => expect(sidePanel()).toBeTruthy());
    expect(treeDrawer()).toBeNull();
  });

  it('in Write search and the panel lie over the page, one at a time, and Revise puts search back with its words', async () => {
    mock({ search_project: found, links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    const main = document.querySelector('.project-main')!;
    const classes = main.className;
    await act(() => runCommand('search.open'));
    await searchFor(user, 'body');
    expect(screen.getByRole('dialog', { name: t('search.label') }).className).toContain('search-over');
    await act(() => runCommand('panel.toggle'));
    expect(sidePanel()!.className).toContain('side-over');
    expect(searchLayer()).toBeNull();
    await act(() => runCommand('search.open'));
    expect(sidePanel()).toBeNull();
    expect(searchBox().value).toBe('body');
    expect(main.className).toBe(classes);
    await act(() => runCommand('editor.toggleMode'));
    expect(screen.getByRole('search', { name: t('search.label') })).toBeTruthy();
    expect(searchBox().value).toBe('body');
  });

  it('in a narrow Write window the panel has a scrim, and a click on it gives the focus back', async () => {
    widths(NARROW_Q, TIGHT_Q);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    const body = bodyBox();
    act(() => body.focus());
    await act(() => runCommand('panel.toggle'));
    await user.click(document.querySelector('.drawer-scrim')!);
    expect(sidePanel()).toBeNull();
    expect(document.activeElement).toBe(body);
  });

  it('closing the panel never gives the focus to something out of sight', async () => {
    widths(NARROW_Q, TIGHT_Q);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(barButton(t('search.label')));
    await act(() => runCommand('panel.toggle'));
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement!.closest('[hidden]')).toBeNull();
  });

  it('an Escape that only ends an accent leaves a layer over the page open', async () => {
    mock({ links_to: () => [] });
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('search.open'));
    fireEvent.keyDown(searchBox(), { key: 'Escape', isComposing: true });
    expect(searchLayer()).toBeTruthy();
  });

  it('Escape in Write closes what is on top first: the link card or the switcher, then the panel', async () => {
    mock({ read_document: readLinked, links_to: () => [] }, linkTree);
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
    await screen.findByText('Tomás');
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('panel.toggle'));
    await user.click(links()[0]);
    expect(screen.getByRole('dialog', { name: t('link.card') })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: t('link.card') })).toBeNull();
    expect(sidePanel()).toBeTruthy();
    await act(() => runCommand('switcher.open'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(sidePanel()).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(sidePanel()).toBeNull();
  });

  it('docked search put away by a narrowing window takes no focus from the text', async () => {
    const resize = widths();
    mock();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    const body = bodyBox();
    await act(() => runCommand('search.open'));
    act(() => body.focus());
    await resize(NARROW_Q, TIGHT_Q);
    expect(searchLayer()).toBeNull();
    expect(document.activeElement).toBe(body);
  });

  it.each([
    ['floating, then docked while the text saved', true],
    ['docked, then floating while the text saved', false],
  ])('a panel asked for %s does not appear', async (_, startsNarrow) => {
    const resize = widths(...(startsNarrow ? [NARROW_Q, TIGHT_Q] : []));
    let saved!: () => void;
    const gate = new Promise<void>((done) => { saved = done; });
    const calls = mock({ ...noPanel, save_document: async () => { await gate; return null; } });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.type(bodyBox(), '!');
    await act(() => runCommand('panel.toggle'));
    await resize(...(startsNarrow ? [] : [NARROW_Q, TIGHT_Q]));
    await act(async () => saved());
    await act(async () => {});
    expect(sidePanel()).toBeNull();
    expect(screen.queryByRole('complementary', { name: t('panel.name') })).toBeNull();
    expect(sent(calls, 'set_panel_open')).toEqual([]);
  });

  it('a tree menu goes when the tree goes out of sight, and takes no Escape with it', async () => {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    item('Chapter 2').focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu')).toBeTruthy();
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('search.open'));
    await user.keyboard('{Escape}');
    expect(searchLayer()).toBeNull();
    await act(() => runCommand('editor.toggleMode'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  const frames = () => act(() => new Promise<void>((done) => { setTimeout(done, 80); }));
  const chapter = () => document.querySelector('.editor-body')!.textContent;
  const openers = {
    search: () => act(() => runCommand('search.open')),
    panel: () => act(() => runCommand('panel.toggle')),
    tree: (user: ReturnType<typeof userEvent.setup>) => user.click(barButton(t('project.showTree'))),
  };
  const layer = { search: () => screen.queryByRole('dialog', { name: t('search.label') }), panel: sidePanel, tree: treeDrawer };
  type Layer = keyof typeof openers;

  it.each<[string, Layer, Layer, string[], boolean]>([
    ['wide Write', 'search', 'panel', [], true],
    ['wide Write', 'panel', 'search', [], true],
    ['narrow Write', 'search', 'panel', [NARROW_Q, TIGHT_Q], true],
    ['narrow Write', 'panel', 'search', [NARROW_Q, TIGHT_Q], true],
    ['a narrow window', 'search', 'panel', [NARROW_Q, TIGHT_Q], false],
    ['a narrow window', 'panel', 'search', [NARROW_Q, TIGHT_Q], false],
    ['a narrow window', 'search', 'tree', [NARROW_Q, TIGHT_Q], false],
    ['a narrow window', 'tree', 'search', [NARROW_Q, TIGHT_Q], false],
    ['a narrow window', 'panel', 'tree', [NARROW_Q, TIGHT_Q], false],
    ['a narrow window', 'tree', 'panel', [NARROW_Q, TIGHT_Q], false],
  ])('in %s, %s -> %s -> back keeps the focus in the layer and the typing out of the chapter', async (_, first, second, queries, write) => {
    widths(...queries);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    if (write) await act(() => runCommand('editor.toggleMode'));
    const before = chapter();
    act(() => bodyBox().focus());
    for (const name of [first, second, first]) {
      await openers[name](user);
      await frames();
      expect(layer[name]()?.contains(document.activeElement), name).toBe(true);
      await user.keyboard('storm');
      expect(chapter()).toBe(before);
    }
  });

  it('search stays, with the focus, until the panel comes up', async () => {
    widths(NARROW_Q, TIGHT_Q);
    let saved!: () => void;
    const gate = new Promise<void>((done) => { saved = done; });
    mock({ ...noPanel, save_document: async () => { await gate; return null; }, search_project: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.type(bodyBox(), '!');
    await act(() => runCommand('search.open'));
    await act(() => runCommand('panel.toggle'));
    expect(layer.search()?.contains(document.activeElement)).toBe(true);
    await act(async () => saved());
    await waitFor(() => expect(sidePanel()?.contains(document.activeElement)).toBe(true));
    expect(searchLayer()).toBeNull();
  });

  it('the tree drawer stays until the panel comes up, and the panel gives the focus back to its button', async () => {
    widths(NARROW_Q, TIGHT_Q);
    let saved!: () => void;
    const gate = new Promise<void>((done) => { saved = done; });
    mock({ ...noPanel, save_document: async () => { await gate; return null; } });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.type(bodyBox(), '!');
    await openers.tree(user);
    await act(() => runCommand('panel.toggle'));
    expect(treeDrawer()?.contains(document.activeElement)).toBe(true);
    await act(async () => saved());
    await waitFor(() => expect(sidePanel()?.contains(document.activeElement)).toBe(true));
    expect(treeDrawer()).toBeNull();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(barButton(t('project.showTree')));
  });

  it('a panel that took the place of search gives the focus back to what search came from', async () => {
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    const body = bodyBox();
    act(() => body.focus());
    await act(() => runCommand('search.open'));
    await act(() => runCommand('panel.toggle'));
    await user.keyboard('{Escape}');
    await frames();
    expect(document.activeElement).toBe(body);
  });

  it('search that took the place of the panel gives the focus back to what the panel came from', async () => {
    widths(NARROW_Q, TIGHT_Q);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(barButton(t('panel.name')));
    await act(() => runCommand('search.open'));
    await user.keyboard('{Escape}');
    await frames();
    expect(document.activeElement).toBe(barButton(t('panel.name')));
  });

  it('Ctrl+E with the focus in search over the page leaves it there once search is docked', async () => {
    mock({ search_project: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    const before = chapter();
    await act(() => runCommand('search.open'));
    await act(() => runCommand('editor.toggleMode'));
    await frames();
    await user.keyboard('storm');
    expect(searchBox().value).toBe('storm');
    expect(chapter()).toBe(before);
  });

  it('Ctrl+E from a button in the floating panel leaves the focus there once the panel is docked', async () => {
    mock({ links_to: () => [], project_view: () => ({ panelOpen: true, recent: [] }) });
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('panel.toggle'));
    const button = sidePanel()!.querySelector('button')!;
    act(() => button.focus());
    await act(() => runCommand('editor.toggleMode'));
    await frames();
    expect(document.activeElement).toBe(button);
  });

  it('Escape in a rename box on screen ends the rename and leaves the tree drawer', async () => {
    widths(NARROW_Q, TIGHT_Q);
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await openers.tree(user);
    item('Chapter 2').focus();
    await user.keyboard('{F2}');
    expect(document.querySelector('.tree-rename')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(document.querySelector('.tree-rename')).toBeNull();
    expect(treeDrawer()).toBeTruthy();
  });

  it('a rename box out of sight does not take the Escape', async () => {
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('project.rename')); // the box is made in the hidden tree
    await act(() => runCommand('panel.toggle'));
    await user.keyboard('{Escape}');
    expect(sidePanel()).toBeNull();
  });

  it('Ctrl+E straight after opening a floating panel leaves the focus in the text', async () => {
    widths(TIGHT_Q);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(barButton(t('panel.name')));
    await act(() => runCommand('editor.toggleMode'));
    await frames();
    expect(document.activeElement).toBe(bodyBox());
  });

  it('a floating panel the window has widened away gives the focus to its button', async () => {
    const resize = widths(TIGHT_Q);
    mock(noPanel);
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(barButton(t('panel.name')));
    await resize();
    expect(document.activeElement).toBe(barButton(t('panel.name')));
  });

  it('search the window has narrowed away gives the focus back to the text', async () => {
    const resize = widths();
    mock();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    const body = bodyBox();
    act(() => body.focus());
    await act(() => runCommand('search.open'));
    await resize(NARROW_Q, TIGHT_Q);
    await frames();
    expect(searchLayer()).toBeNull();
    expect(document.activeElement).toBe(body);
  });

  it('an accent ended with key code 229 leaves search open', async () => {
    mock();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('search.open'));
    fireEvent.keyDown(searchBox(), { key: 'Escape', keyCode: 229 });
    expect(searchLayer()).toBeTruthy();
  });

  const chooseBySwitcher = async (user: ReturnType<typeof userEvent.setup>) => {
    await act(() => runCommand('switcher.open'));
    await user.type(screen.getByRole('combobox'), 'Chapter 2');
    await user.keyboard('{Enter}');
  };
  const dialog = async () => { await act(() => runCommand('project.moveToFolder')); };
  const inDialog = () => screen.queryByRole('dialog', { name: t('move.title') });

  it.each<[string, string[], boolean]>([
    ['Revise', [], false], ['Write', [], true], ['a narrow window', [NARROW_Q, TIGHT_Q], false], ['narrow Write', [NARROW_Q, TIGHT_Q], true],
  ])('in %s an item chosen with nothing done meanwhile gets the cursor, however late it loads', async (_, queries, write) => {
    widths(...queries);
    const slow = held('d2');
    mock({ read_document: slow.read_document, links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    if (write) await act(() => runCommand('editor.toggleMode'));
    act(() => bodyBox().focus());
    await chooseBySwitcher(user);
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(bodyBox());
  });

  it.each<[string, string[], boolean, (user: ReturnType<typeof userEvent.setup>) => Promise<unknown>, () => HTMLElement | null]>([
    ['search', [], true, openers.search, layer.search],
    ['search', [NARROW_Q, TIGHT_Q], false, openers.search, layer.search],
    ['the panel', [], true, openers.panel, sidePanel],
    ['the panel', [NARROW_Q, TIGHT_Q], false, openers.panel, sidePanel],
    ['the tree drawer', [NARROW_Q, TIGHT_Q], false, openers.tree, treeDrawer],
    ['a dialog', [], true, dialog, inDialog],
  ])('an item that loads late leaves %s its focus (%s, Write: %s)', async (_, queries, write, openIt, up) => {
    widths(...queries);
    const slow = held('d2');
    mock({ read_document: slow.read_document, links_to: () => [], search_project: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    if (write) await act(() => runCommand('editor.toggleMode'));
    act(() => bodyBox().focus());
    await chooseBySwitcher(user);
    await openIt(user);
    await frames();
    const held2 = document.activeElement;
    expect(up()?.contains(held2)).toBe(true);
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(up()?.contains(document.activeElement)).toBe(true);
    await user.keyboard('storm');
    expect(chapter()).toBe('Body of d2');
  });

  it.each<[string, () => Promise<unknown>, () => HTMLElement | null]>([
    ['a dialog', dialog, inDialog],
    ['the switcher', () => act(() => runCommand('switcher.open')), () => screen.queryByRole('dialog', { name: t('switcher.label') })],
  ])('a panel still waiting for the save does not come up over %s', async (_, openIt, up) => {
    widths(TIGHT_Q);
    let saved!: () => void;
    const gate = new Promise<void>((done) => { saved = done; });
    mock({ ...noPanel, save_document: async () => { await gate; return null; } });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.type(bodyBox(), '!');
    await act(() => runCommand('panel.toggle'));
    await openIt();
    await act(async () => saved());
    await frames();
    expect(sidePanel()).toBeNull();
    expect(up()?.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(up()).toBeNull();
  });

  it('narrowing with the focus in the docked tree gives it to the tree button', async () => {
    const resize = widths();
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(item('Chapter 1'));
    await frames();
    act(() => item('Chapter 1').focus());
    await resize(NARROW_Q, TIGHT_Q);
    await frames();
    expect(document.activeElement).toBe(barButton(t('project.showTree')));
    await user.keyboard('storm');
    expect(chapter()).toBe('Body of d1');
  });

  it('narrowing with a rename box open keeps the typed name and leaves the chapter alone', async () => {
    const resize = widths();
    const calls = mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    act(() => item('Chapter 2').focus());
    await user.keyboard('{F2}');
    await user.keyboard('Ne');
    await resize(NARROW_Q, TIGHT_Q);
    await frames();
    expect(document.activeElement).toBe(barButton(t('project.showTree')));
    await user.keyboard('storm');
    expect(chapter()).toBe('Body of d1');
    expect(sent(calls, 'rename_node').map((c) => c.args.title)).toEqual(['Ne']);
  });

  it('a rename box left for the text does not call the focus back', async () => {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    act(() => item('Chapter 2').focus());
    await user.keyboard('{F2}');
    const text = () => document.querySelector<HTMLElement>('.ProseMirror')!;
    await act(async () => text().focus());
    await frames();
    expect(document.querySelector('.tree-rename')).toBeNull();
    expect(document.activeElement).toBe(text());
  });

  it('the title of a new note that loads late does not take the focus from search', async () => {
    widths(NARROW_Q, TIGHT_Q);
    const slow = held('new1');
    mock({ read_document: slow.read_document, create_note: () => 'new1' });
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(async () => { void runCommand('project.newNote'); });
    await openers.search();
    await slow.release();
    await shown('Title new1');
    await frames();
    expect(layer.search()?.contains(document.activeElement)).toBe(true);
  });

  it('closing the switcher with nowhere to go back to leaves the text behind search alone', async () => {
    mock({ search_project: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('search.open'));
    act(() => searchBox().blur());
    await act(() => runCommand('switcher.open'));
    await user.keyboard('{Escape}');
    await frames();
    expect(document.activeElement).toBe(document.body);
  });

  it('Open in a docked preview puts the cursor in the text', async () => {
    mock({ read_document: readLinked, links_to: () => [], project_view: () => ({ panelOpen: true, recent: [] }) }, linkTree);
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
    await screen.findByText('Tomás');
    await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
    await user.click(await screen.findByRole('button', { name: t('panel.open') }));
    await shown(`Title ${TOMAS}`);
    await frames();
    expect(document.activeElement).toBe(bodyBox());
  });

  it.each<[string, boolean, 'hit' | 'switcher']>([
    ['Write, a hit chosen', true, 'hit'],
    ['Revise, chosen with the switcher from the box', false, 'switcher'],
  ])('%s: typing in the search box while the item loads stays there', async (_, write, how) => {
    const slow = held('d2');
    mock({ read_document: slow.read_document, search_project: found, links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    if (write) await act(() => runCommand('editor.toggleMode'));
    await act(() => runCommand('search.open'));
    await searchFor(user, 'body');
    if (how === 'switcher') await chooseBySwitcher(user);
    else await user.click(screen.getByRole('button', { name: 'Body of d2' }));
    await user.click(searchBox());
    await user.type(searchBox(), 'x');
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(searchBox());
    await user.keyboard('storm');
    expect(searchBox().value).toBe('bodyxstorm');
    expect(chapter()).toBe('Body of d2');
  });

  it('an item chosen from the docked search box, with nothing more typed, gets the cursor', async () => {
    const slow = held('d2');
    mock({ read_document: slow.read_document, search_project: found, links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('search.open'));
    await chooseBySwitcher(user);
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(document.querySelector('.ProseMirror'));
  });

  it.each(['search', 'panel'] as const)('in Write, choosing from the text with the %s open beside it ends in the text', async (name) => {
    mock({ links_to: () => [], search_project: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await act(() => runCommand('editor.toggleMode'));
    await openers[name]();
    const text = () => document.querySelector<HTMLElement>('.ProseMirror')!;
    act(() => text().focus());
    await chooseBySwitcher(user);
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(text());
  });

  const renamed = (calls: { cmd: string; args: any }[]) => sent(calls, 'rename_node').map((c) => c.args.title);
  const boxFor = (title: string) => screen.queryByRole('textbox', { name: t('project.renameLabel', { title }) }) as HTMLInputElement | null;
  const chooseSlowly = async (over: Record<string, (args: any) => unknown> = {}) => {
    const slow = held('d2');
    const calls = mock({ read_document: slow.read_document, links_to: () => [], search_project: () => [], ...over });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    act(() => item('Scene').focus());
    await chooseBySwitcher(user);
    return { slow, calls, user };
  };

  it('a rename box opened on the row an item was chosen from keeps what is typed when the item arrives', async () => {
    const { slow, calls, user } = await chooseSlowly();
    act(() => item('Scene').focus());
    await user.keyboard('{F2}');
    await user.keyboard('Harb');
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(boxFor('Scene'));
    await user.keyboard('our{Enter}');
    await waitFor(() => expect(renamed(calls)).toEqual(['Harbour']));
    expect(chapter()).toBe('Body of d2');
  });

  it.each([['another row', 'Scene'], ['the item that is loading', 'Chapter 2']])('a name entered for %s while an item loads is saved once it has', async (_, row) => {
    const { slow, calls, user } = await chooseSlowly();
    act(() => item(row).focus());
    await user.keyboard('{F2}');
    await user.keyboard('Harbour{Enter}');
    await slow.release();
    await shown(row === 'Scene' ? 'Title d2' : 'Harbour');
    await waitFor(() => expect(renamed(calls)).toEqual(['Harbour']));
    await frames();
    if (row === 'Scene') expect(document.activeElement).toBe(item('Scene'));
  });

  it('closing while an item loads waits for a name on its way, and not for the item', async () => {
    const renames = heldRenames();
    const { calls, user } = await chooseSlowly({ rename_node: renames.rename_node });
    act(() => item('Scene').focus());
    await user.keyboard('{F2}');
    await user.keyboard('Harbour{Enter}');
    const closed = win.handler!({ preventDefault: () => {} } as CloseEvent);
    await frames();
    expect(win.destroy).not.toHaveBeenCalled();
    await act(async () => renames.jobs[0].ok());
    await act(() => closed);
    expect(renamed(calls)).toEqual(['Harbour']);
    expect(win.destroy).toHaveBeenCalled();
  });

  it('a rename that finishes on the open item does not take the focus from search', async () => {
    const renames = heldRenames();
    mock({ rename_node: renames.rename_node, search_project: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.type(titleField(), 'x');
    await act(() => runCommand('switcher.open'));
    await user.type(screen.getByRole('combobox'), 'Chapter 1');
    await user.keyboard('{Enter}');
    await act(() => runCommand('search.open'));
    await user.keyboard('sto');
    await act(async () => renames.jobs[0].ok());
    await frames();
    await user.keyboard('rm');
    expect(searchBox().value).toBe('storm');
    expect(chapter()).toBe('Body of d1');
  });

  const renameScene = async (user: ReturnType<typeof userEvent.setup>) => {
    act(() => item('Scene').focus());
    await user.keyboard('{F2}');
    await user.keyboard('Harbour{Enter}');
    await frames();
    expect(document.activeElement).toBe(item('Scene'));
  };

  it.each(['the project path popover', 'the floating panel'])('the row gets the focus back after a rename with %s open', async (what) => {
    const panel = what === 'the floating panel';
    if (panel) widths(TIGHT_Q);
    mock({ links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    if (panel) await openers.panel();
    else await user.click(screen.getByRole('button', { name: t('project.whereLabel', { name: 'The Harbour' }) }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await renameScene(user);
  });

  it('a late item still gets the cursor with the project path popover open', async () => {
    const slow = held('d2');
    mock({ read_document: slow.read_document });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await chooseBySwitcher(user);
    act(() => screen.getByRole('button', { name: t('project.whereLabel', { name: 'The Harbour' }) }).click());
    expect(screen.getByRole('dialog')).toBeTruthy();
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(document.querySelector('.ProseMirror'));
  });

  it('search opened from a title the page does not show gives the focus to the text', async () => {
    // jsdom lays nothing out: stands in for the CSS that hides the title in Write.
    Element.prototype.checkVisibility = function (this: Element) { return !this.closest('.project-write .project-scroll h1'); };
    try {
      mock({ search_project: () => [] });
      const user = userEvent.setup();
      render(<Project opened={opened()} onBack={vi.fn()} />);
      await shown();
      await act(() => runCommand('editor.toggleMode'));
      act(() => titleField().focus()); // only jsdom lets it: it has nothing laid out to refuse with
      await act(() => runCommand('search.open'));
      await user.keyboard('{Escape}');
      await frames();
      expect(document.activeElement).toBe(document.querySelector('.ProseMirror'));
    } finally {
      delete (Element.prototype as Partial<Element>).checkVisibility;
    }
  });

  it('a new document made slowly does not take what is being typed in the title', async () => {
    let made!: (id: string) => void;
    mock({ create_document: () => new Promise((done) => { made = done; }) });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await user.click(screen.getByRole('button', { name: t('project.newDocument') }));
    await user.click(titleField());
    await user.keyboard('sto');
    await act(async () => made('d3'));
    await frames();
    await user.keyboard('rm');
    expect(titleField().value).toContain('storm');
  });

  it.each([['snapshot.save'], ['snapshot.list']])('%s asked for before typing somewhere else does not open over it', async (command) => {
    let saved = () => {}; // the name box waits for no save
    let held = false;
    mock({
      save_document: () => (held ? new Promise<void>((done) => { saved = done; }) : null),
      list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }],
      search_project: () => [],
    });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    held = true;
    await user.type(bodyBox(), '!');
    await act(async () => { void runCommand(command); });
    if (command === 'snapshot.save') await user.keyboard('{Escape}'); // it opened at once, before anything was typed
    await act(() => runCommand('search.open'));
    await user.keyboard('sto');
    held = false;
    await act(async () => saved());
    await frames();
    await user.keyboard('rm');
    expect(screen.queryAllByRole('dialog')).toEqual([]);
    expect(searchBox().value).toBe('storm');
  });

  it('a panel still waiting for the save does not take the focus from the title', async () => {
    widths(TIGHT_Q);
    let saved!: () => void;
    let held = false;
    mock({ save_document: () => (held ? new Promise<void>((done) => { saved = done; }) : null), links_to: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    held = true;
    await user.type(bodyBox(), '!');
    await openers.panel();
    await user.click(titleField());
    await user.keyboard('sto');
    held = false;
    await act(async () => saved());
    await frames();
    await user.keyboard('rm');
    expect(sidePanel()).toBeNull();
    expect(titleField().value).toContain('storm');
  });

  // Fix round 4: what waits, names on their way, and closing.
  const gated = (cmd: string) => {
    const waiting: (() => void)[] = [];
    let on = false;
    return {
      hold: () => { on = true; },
      release: () => act(async () => { on = false; waiting.splice(0).forEach((go) => go()); }),
      over: { [cmd]: () => (on ? new Promise<null>((done) => { waiting.push(() => done(null)); }) : null) },
    };
  };
  const rename = async (user: ReturnType<typeof userEvent.setup>, row: string, keys: string) => {
    act(() => item(row).focus());
    await user.keyboard('{F2}');
    await user.keyboard(keys);
  };
  const close = () => win.handler!({ preventDefault: () => {} } as CloseEvent);
  const slowClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  const linked = async () => {
    widths(TIGHT_Q);
    const save = gated('save_document');
    mock({ read_document: readLinked, ...noPanel, ...save.over }, linkTree);
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
    await screen.findByText('Tomás');
    save.hold();
    await user.type(bodyBox(), '!');
    return { save, user };
  };
  const followLink = () => act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });

  it('a link followed during a slow save does not take the focus from the title', async () => {
    const { save, user } = await linked();
    await followLink();
    await user.click(titleField());
    await user.keyboard('sto');
    await save.release();
    await frames();
    await user.keyboard('rm');
    expect(titleField().value).toContain('storm');
    expect(sidePanel()).toBeNull();
  });

  it('a link followed during a slow save, with nothing done since, still opens the panel', async () => {
    const { save } = await linked();
    await followLink();
    await save.release();
    await waitFor(() => expect(sidePanel()?.contains(document.activeElement)).toBe(true));
  });

  it('a link followed in one layout does not open the panel in another', async () => {
    const { save } = await linked();
    await followLink();
    await act(() => runCommand('editor.toggleMode'));
    await save.release();
    await frames();
    expect(sidePanel()).toBeNull();
  });

  it.each(['by key', 'by a link'])('a panel asked for %s does not come up over typing that went on in the text', async (how) => {
    const { save, user } = await linked();
    if (how === 'by key') await openers.panel();
    else await followLink();
    await user.keyboard('sto');
    await save.release();
    await frames();
    await user.keyboard('rm');
    expect(sidePanel()).toBeNull();
    expect(chapter()).toContain('storm');
  });

  it('a panel button pressed while an item loads does not become where that item was chosen', async () => {
    const { slow, user } = await chooseSlowly();
    act(() => screen.getByRole('button', { name: t('project.back') }).focus());
    await openers.panel();
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('project.back') }));
    void user;
  });

  // The key is not the person using what they chose from.
  it.each([['Shift', '{Shift}'], ['Ctrl', '{Control}'], ['a second Enter', '{Enter}']])('%s on the chosen row does not keep the cursor from the text', async (_, key) => {
    const { slow, user } = await chooseSlowly();
    await user.keyboard(key);
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(document.querySelector('.ProseMirror'));
  });

  it('Enter in the text is typing: a panel still waiting does not come up over it', async () => {
    const { save } = await linked();
    act(() => bodyBox().focus());
    await openers.panel();
    fireEvent.keyDown(bodyBox(), { key: 'Enter' });
    await save.release();
    await frames();
    expect(sidePanel()).toBeNull();
  });

  it('the snapshot name box opens at once, so what is typed next is its name and not the chapter', async () => {
    const save = gated('save_document');
    const calls = mock({ ...save.over, take_snapshot: () => 's1' });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    save.hold();
    await user.type(bodyBox(), '!');
    const before = chapter();
    await act(async () => { void runCommand('snapshot.save'); });
    await user.keyboard('Before{Enter}');
    expect(chapter()).toBe(before);
    expect(sent(calls, 'take_snapshot')).toEqual([]); // the text goes first
    await save.release();
    await waitFor(() => expect(sent(calls, 'take_snapshot').map((c) => c.args.kind.name)).toEqual(['Before']));
  });

  it('a version list that does not open says so', async () => {
    const save = gated('save_document');
    mock({ ...save.over, list_snapshots: () => [] });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    save.hold();
    await user.type(bodyBox(), '!');
    await act(async () => { void runCommand('snapshot.list'); });
    await user.keyboard('sto');
    await save.release();
    await frames();
    await user.keyboard('rm');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chapter()).toContain('storm');
    expect(screen.getByRole('alert').textContent).toBe(t('snapshot.listNotOpened'));
  });

  // "New folder" is on its way until release().
  const makingFolder = async (over: Record<string, (args: any) => unknown> = {}) => {
    const make = gated('create_folder');
    make.hold();
    const ctx = await setup({ ...make.over, ...over });
    await ctx.user.click(screen.getByRole('button', { name: t('project.newFolder') }));
    expect(sent(ctx.calls, 'create_folder')).toHaveLength(1);
    return { ...ctx, make };
  };

  it.each([['left unfinished', ''], ['entered', '{Enter}']])('a title %s after a tree name for the open item stays, and the newer name is sent last', async (_, end) => {
    const { calls, user, make } = await makingFolder();
    await rename(user, 'Chapter 1', 'Aaa{Enter}');
    expect(titleField().value).toBe('Aaa');
    await user.clear(titleField());
    await user.type(titleField(), `Bbb${end}`);
    await make.release();
    await frames();
    expect(titleField().value).toBe('Bbb');
    expect(renamed(calls)).toEqual(end ? ['Aaa', 'Bbb'] : ['Aaa']);
  });

  it('two names for one row during an action are both sent, in order, also when the second is the old name', async () => {
    const renames = heldRenames();
    const { calls, user } = await makingFolder({ rename_node: renames.rename_node });
    await rename(user, 'Chapter 2', 'Aaa{Enter}');
    act(() => item('Chapter 2').focus());
    await user.keyboard('{F2}');
    expect(boxFor('Aaa')!.value).toBe('Aaa'); // the newest name, not the tree's
    await user.keyboard('Chapter 2{Enter}');
    await act(async () => renames.jobs[0].ok());
    await waitFor(() => expect(renames.jobs).toHaveLength(2));
    await act(async () => renames.jobs[1].ok());
    expect(sent(calls, 'rename_node').map((c) => [c.args.id, c.args.title])).toEqual([['d2', 'Aaa'], ['d2', 'Chapter 2']]);
  });

  it('a rename box left as it was, over a name still on its way, does not undo it', async () => {
    const renames = heldRenames();
    const { calls, user } = await setup({ rename_node: renames.rename_node });
    await rename(user, 'Chapter 2', 'Aaa{Enter}');
    await rename(user, 'Chapter 2', '{Enter}');
    await act(async () => renames.jobs[0].ok());
    await frames();
    expect(renamed(calls)).toEqual(['Aaa']);
  });

  it('an old title or tree that arrives after a rename does not replace the new one', async () => {
    const names = { d1: 'Chapter 1' };
    const waiting: (() => void)[] = [];
    let hold = false;
    // Answers with what was so when it was asked.
    const slow = (now: () => unknown) => () => { const then = now(); return hold ? new Promise((done) => { waiting.push(() => done(then)); }) : then; };
    const tree = () => [{ ...baseTree()[0], children: [doc('d1', names.d1), doc('d2', 'Chapter 2')] }];
    const calls = mock({
      read_document: slow(() => ({ title: names.d1, body: 'Body' })),
      project_tree: slow(tree),
      rename_node: (a) => { names.d1 = a.title; return null; },
    });
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: tree() })} onBack={vi.fn()} />);
    await shown('Chapter 1');
    const let1 = (n: number) => act(async () => { waiting.splice(n, 1)[0](); });
    hold = true;
    await act(async () => { void runCommand('project.newFolder'); });
    await waitFor(() => expect(waiting).toHaveLength(1)); // the folder's tree
    await let1(0);
    await waitFor(() => expect(waiting).toHaveLength(1)); // its read of the open item
    await user.clear(titleField());
    await user.type(titleField(), 'Harbour{Enter}');
    await waitFor(() => expect(waiting).toHaveLength(2)); // the rename's tree
    await let1(1);
    await let1(0);
    await frames();
    expect(renamed(calls)).toEqual(['Harbour']);
    expect(titleField().value).toBe('Harbour');
    // The same for two trees that cross.
    await act(async () => { void runCommand('project.newFolder'); });
    await waitFor(() => expect(waiting).toHaveLength(1));
    await user.clear(titleField());
    await user.type(titleField(), 'Pier{Enter}');
    await waitFor(() => expect(waiting).toHaveLength(2));
    await let1(1);
    await let1(0);
    expect(item('Pier')).toBeTruthy();
  });

  it('a name entered after Restore was pressed outlives the restored title', async () => {
    const save = gated('save_document');
    const { calls, user } = await setup({ ...save.over, list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }] });
    await act(async () => { await runCommand('snapshot.list'); });
    save.hold();
    await user.type(bodyBox(), '!');
    await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
    expect(sent(calls, 'restore_snapshot')).toEqual([]); // the text goes first
    await rename(user, 'Chapter 1', 'Harbour{Enter}');
    await save.release();
    await waitFor(() => expect(sent(calls, 'restore_snapshot')).toHaveLength(1));
    await waitFor(() => expect(titleField().value).toBe('Harbour'));
    const order = calls.map((c) => c.cmd).filter((c) => c === 'restore_snapshot' || c === 'rename_node');
    expect(order).toEqual(['rename_node', 'restore_snapshot', 'rename_node']); // the snapshot brought its own title
  });

  it('a name entered while the snapshot is being restored is saved after it', async () => {
    const back = gated('restore_snapshot');
    back.hold();
    const { calls, user } = await setup({ ...back.over, list_snapshots: () => [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }] });
    await act(async () => { await runCommand('snapshot.list'); });
    await user.click(await screen.findByRole('button', { name: t('snapshot.restore') }));
    await waitFor(() => expect(sent(calls, 'restore_snapshot')).toHaveLength(1));
    await rename(user, 'Chapter 1', 'Harbour{Enter}');
    expect(renamed(calls)).toEqual([]);
    await back.release();
    await waitFor(() => expect(titleField().value).toBe('Harbour'));
    expect(renamed(calls)).toEqual(['Harbour']);
  });

  it.each(['taken', 'refused'])('the error of a load that failed stays when a name entered meanwhile is %s', async (end) => {
    const renames = heldRenames();
    let fail!: () => void;
    const calls = mock({ rename_node: renames.rename_node, read_document: ({ id }) => (id === 'd2' ? new Promise((_, no) => { fail = () => no({ code: 'Locked', detail: '' }); }) : { title: `Title ${id}`, body: '' }) });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await shown();
    await chooseBySwitcher(user);
    await rename(user, 'Scene', 'Harbour{Enter}');
    await act(async () => fail());
    await act(async () => { if (end === 'taken') renames.jobs[0].ok(); else renames.jobs[0].fail(); });
    await frames();
    expect(renamed(calls)).toEqual(['Harbour']);
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent);
    expect(alerts).toContain(t('error.Locked'));
    expect(alerts).toHaveLength(end === 'taken' ? 1 : 2);
  });

  it('closing stops once when a tree name was refused, even if a later name for another item was taken', async () => {
    const { user } = await makingFolder({ rename_node: ({ id }) => (id === 'd2' ? Promise.reject({ code: 'Locked', detail: '' }) : null) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    await rename(user, 'Notes', 'Papers{Enter}');
    await act(close);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Harbour');
    await calmly(() => act(close));
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a name entered during the closing snapshot is waited for, and its failure stops the close', async () => {
    const snap = gated('take_snapshot');
    const { user } = await setup({ ...snap.over, rename_node: () => Promise.reject({ code: 'Locked', detail: '' }) });
    await user.type(bodyBox(), '!');
    snap.hold();
    let closed!: Promise<void>;
    await act(async () => { closed = close(); });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    await snap.release();
    await act(() => closed);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Harbour');
    await user.type(bodyBox(), 'x'); // it takes typing again
    expect(chapter()).toContain('x');
  });

  it('Back waits for a name entered during its snapshot, and stops when it is refused', async () => {
    const snap = gated('take_snapshot');
    const { calls, user } = await setup({ ...snap.over, rename_node: () => Promise.reject({ code: 'Locked', detail: '' }) });
    await user.type(bodyBox(), '!');
    snap.hold();
    await user.click(screen.getByRole('button', { name: t('project.back') }));
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    await snap.release();
    await frames();
    expect(sent(calls, 'close_project')).toEqual([]);
    expect(screen.getByRole('alert').textContent).toContain('Harbour');
  });

  it.each(['rename_node', 'save_document', 'take_snapshot'])('a %s that never answers holds the close with a message; closing again quits', async (cmd) => {
    const { calls, user } = await setup({ [cmd]: () => new Promise(() => {}) });
    await user.type(bodyBox(), '!');
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await act(async () => { void close(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(sent(calls, 'save_document')).toHaveLength(1); // the text, before anything is waited for
    await act(close); // too soon: nothing has been said yet
    expect(win.destroy).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('alert').textContent).toBe(t('editor.closeWaiting'));
    await pass(2000); // time to read it
    await act(async () => { void close(); await vi.advanceTimersByTimeAsync(1000); }); // the last save gets a second
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('typing in the title while an item loads does not go on in that item', async () => {
    const { slow, user } = await chooseSlowly();
    await user.click(titleField());
    await user.keyboard('sto');
    await slow.release();
    await shown('Title d2');
    await frames();
    const before = chapter();
    await user.keyboard('rm');
    expect(chapter()).toBe(before);
    expect(document.activeElement).not.toBe(bodyBox());
  });

  it('writing on in the text while an item loads still leaves the cursor in the text', async () => {
    const { slow, user } = await chooseSlowly();
    act(() => bodyBox().focus());
    await user.keyboard('x');
    await slow.release();
    await shown('Title d2');
    await frames();
    expect(document.activeElement).toBe(document.querySelector('.ProseMirror'));
  });

  it('text written after the closing message is sent before the next close quits', async () => {
    const { calls, user } = await setup({ rename_node: () => new Promise(() => {}) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await act(async () => { void close(); });
    await pass(7000);
    let last = 0;
    win.destroy.mockImplementation(async () => { last = sent(calls, 'save_document').length; });
    act(() => { bodyBox().querySelector('p')!.textContent = 'Written since'; });
    await pass(0);
    await act(async () => { void close(); await vi.advanceTimersByTimeAsync(1000); }); // the rename still never answers
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(last).toBe(1);
    expect(sent(calls, 'save_document')[0].args.body).toContain('Written since');
  });

  // Close requests at these moments, over one save that takes `ms`.
  const clicking = async (ms: number, at: number[], refused = false) => {
    let kept: boolean | null = null; // whether the text was saved when the window went
    let saved = false;
    const ctx = await setup({ save_document: () => new Promise((done, no) => { setTimeout(() => { if (refused) no({ code: 'Locked', detail: '' }); else { saved = true; done(null); } }, ms); }) });
    win.destroy.mockImplementation(async () => { kept = saved; });
    await ctx.user.type(bodyBox(), '!');
    slowClock();
    let now = 0;
    for (const t of at) { await pass(t - now); now = t; await act(async () => { void close(); }); }
    return { ...ctx, kept: () => kept, until: async (t: number) => { await pass(t - now); now = t; } };
  };

  it.each([
    ['a few impatient ones', 7000, [0, 1000, 4000, 5100]],
    ['one a second', 9500, [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000]],
  ])('close requests that do not wait for the message never quit before the save: %s', async (_, ms, at) => {
    const c = await clicking(ms, at);
    await c.until(ms - 1);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(t('editor.closeWaiting'));
    await c.until(ms + 1500);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(c.kept()).toBe(true);
  });

  it('a request that came too soon starts the two seconds again; a calm one then quits', async () => {
    const c = await clicking(1e9, [0, 6500, 8000]);
    await c.until(9900);
    await act(async () => { void close(); });
    await c.until(11800);
    expect(win.destroy).not.toHaveBeenCalled();
    await c.until(12000);
    await act(async () => { void close(); });
    await c.until(13100);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['with nothing asked since', 7000, [0, 1000, 5100]],
    ['during the last second of a calm request', 7500, [0, 7200]],
  ])('a save refused after the message keeps the window open with its error: %s', async (_, ms, at) => {
    const c = await clicking(ms, at, true);
    await c.until(8300);
    expect(win.destroy).not.toHaveBeenCalled();
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent);
    expect(alerts).toContain(t('editor.closeBlocked'));
    expect(alerts).toContain(t('editor.saveFailed', { reason: t('error.Locked') }));
    expect(alerts).not.toContain(t('editor.closeWaiting'));
  });

  it('text written after the message and refused stops the calm request once', async () => {
    const { user } = await setup({ rename_node: () => new Promise(() => {}), save_document: () => Promise.reject({ code: 'Locked', detail: '' }) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await act(async () => { void close(); });
    await pass(7000);
    act(() => { bodyBox().querySelector('p')!.textContent = 'Written since'; });
    await pass(0);
    await act(async () => { void close(); await vi.advanceTimersByTimeAsync(1000); });
    expect(win.destroy).not.toHaveBeenCalled();
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain(t('editor.closeBlocked'));
    await pass(2000);
    await act(async () => { void close(); await vi.advanceTimersByTimeAsync(1000); });
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a title typed after the message, not entered, is sent by the request that quits', async () => {
    const c = await clicking(1e9, [0]);
    await c.until(5000);
    fireEvent.change(titleField(), { target: { value: 'Harbour' } });
    await c.until(7000);
    expect(renamed(c.calls)).toEqual([]);
    await act(async () => { void close(); });
    await c.until(8000);
    expect(renamed(c.calls)).toEqual(['Harbour']);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  // --- One rule: a warning is passed only when it has been up for two seconds with no close request in between ---

  const LOCKED = { code: 'Locked', detail: '' };
  const refuse = () => Promise.reject(LOCKED);
  const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);
  const ask = (ms = 0) => act(async () => { void close(); await vi.advanceTimersByTimeAsync(ms); });
  const write = async (text: string) => { act(() => { bodyBox().querySelector('p')!.textContent = text; }); await pass(0); };
  const writable = () => bodyBox().getAttribute('contenteditable') === 'true';
  const dismiss = (text: string) => fireEvent.click(within(screen.getByText(text).closest('.banner-error') as HTMLElement).getByRole('button'));

  it('a stuck name that is saved after the text was refused leaves the window open, and the item writable', async () => {
    const renames = heldRenames();
    const { user } = await setup({ rename_node: renames.rename_node, save_document: refuse });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(7000);
    await write('Written since');
    await ask(1000);
    expect(alerts()).toContain(t('editor.closeBlocked'));
    expect(alerts()).not.toContain(t('editor.closeWaiting'));
    expect(writable()).toBe(true);
    await act(async () => { renames.jobs[0].ok(); });
    await pass(1000);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(writable()).toBe(true);
  });

  it('a stuck save that is refused after a refused name stopped the close changes nothing', async () => {
    let fail!: () => void;
    const { user } = await setup({ rename_node: refuse, save_document: () => new Promise((_, no) => { fail = () => no(LOCKED); }) });
    await user.type(bodyBox(), '!');
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(7000);
    await ask(1000);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts()).toEqual([expect.stringContaining('Harbour')]);
    expect(writable()).toBe(true);
    await act(async () => { fail(); });
    await pass(0);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts()).not.toContain(t('editor.closeBlocked'));
    expect(writable()).toBe(true);
  });

  it('a calm request never quits while a newer one is still saving', async () => {
    const c = await clicking(7500, [0, 7200, 7600], true);
    await c.until(14000);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  it.each([
    ['save', { save_document: refuse }],
    ['name', { rename_node: refuse }],
  ])('after a refused %s, quick closes stay and each starts the two seconds again; a calm one quits', async (what, over) => {
    const { user } = await setup(over);
    if (what === 'save') await user.type(bodyBox(), '!');
    else await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await ask();
    await pass(1500);
    await ask();
    await pass(1900);
    await ask();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts().includes(t('editor.closeBlocked'))).toBe(what === 'save');
    await pass(2000);
    await ask();
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('refused text and a refused name together do not hold the window for ever', async () => {
    const { user } = await setup({ save_document: refuse, rename_node: refuse });
    await user.type(bodyBox(), '!');
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    for (let i = 0; i < 2; i++) { await pass(2000); await ask(); }
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a name refused during a calm close is news, and stops it', async () => {
    const { user } = await setup({ rename_node: refuse });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(2000);
    fireEvent.change(titleField(), { target: { value: 'Storm' } });
    await ask();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts().join()).toContain('Storm');
  });

  it('a calm request does not cut short the save of a close that has not said it is slow', async () => {
    let refused = true;
    const { user } = await setup({ save_document: () => (refused ? refuse() : new Promise(() => {})) });
    await user.type(bodyBox(), '!');
    slowClock();
    await ask();
    refused = false;
    await pass(2000);
    await ask();
    await pass(2500);
    await ask(1000);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  it('the message goes when the save succeeds, and the next refusal is news again', async () => {
    let refused = true;
    const { user } = await setup({ save_document: () => (refused ? refuse() : null) });
    await user.type(bodyBox(), '!');
    slowClock();
    await ask();
    expect(alerts()).toContain(t('editor.closeBlocked'));
    refused = false;
    await pass(5100); // tried again
    expect(alerts()).toEqual([]);
    refused = true;
    await write('Written since');
    await ask();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts()).toContain(t('editor.closeBlocked'));
  });

  it('dismissing the message forgets it: the next close warns again', async () => {
    const { user } = await setup({ save_document: refuse });
    await user.type(bodyBox(), '!');
    slowClock();
    await ask();
    await pass(2000);
    dismiss(t('editor.closeBlocked'));
    expect(alerts()).not.toContain(t('editor.closeBlocked'));
    await ask();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts()).toContain(t('editor.closeBlocked'));
  });

  it('dismissing a refused name lets the next close go', async () => {
    const { user } = await setup({ rename_node: refuse });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    fireEvent.click(within(screen.getByRole('alert').closest('.banner-error') as HTMLElement).getByRole('button'));
    await act(close);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('dismissing the message of a close that is still held shows it again at the next request', async () => {
    const { user } = await setup({ rename_node: () => new Promise(() => {}) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(7000);
    dismiss(t('editor.closeWaiting'));
    await ask(1000);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts()).toEqual([t('editor.closeWaiting')]);
    await pass(2000);
    await ask(1000);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('text saved while a name is stuck leaves the message up, and a calm close quits', async () => {
    const { calls, user } = await setup({ rename_node: () => new Promise(() => {}) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(5000);
    await write('Written since');
    await pass(2100);
    expect(sent(calls, 'save_document')).toHaveLength(1);
    expect(alerts()).toEqual([t('editor.closeWaiting')]);
    await ask(1000);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a calm close after a refused name still waits for a slow save', async () => {
    let saved = false;
    let kept = false;
    const { user } = await setup({ rename_node: refuse, save_document: () => new Promise<null>((done) => { setTimeout(() => { saved = true; done(null); }, 4000); }) });
    win.destroy.mockImplementation(async () => { kept = saved; });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(1900);
    await write('Written since');
    await pass(100);
    await ask(3900);
    expect(win.destroy).not.toHaveBeenCalled();
    await pass(200);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(kept).toBe(true);
  });

  it('the item takes no typing while a calm request over a stuck step quits, and does again if the window stays', async () => {
    const destroy = heldDestroy();
    const { user } = await setup({ rename_node: () => new Promise(() => {}) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(7000);
    expect(writable()).toBe(true);
    await ask();
    expect(writable()).toBe(false); // from the start of its one second
    await pass(1000);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(writable()).toBe(false);
    await act(async () => { destroy.fail(); });
    expect(writable()).toBe(true);
    expect(alerts()).toEqual([t('error.Locked')]);
  });

  it('a close still held by its snapshot is over once a later one was stopped by a refused name', async () => {
    const snap = gated('take_snapshot');
    const { user } = await setup({ ...snap.over, rename_node: refuse });
    await user.type(bodyBox(), '!');
    snap.hold();
    slowClock();
    await ask();
    fireEvent.keyDown(item('Chapter 2'), { key: 'F2' });
    fireEvent.change(boxFor('Chapter 2')!, { target: { value: 'Harbour' } });
    await pass(7000);
    await ask(1000);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(writable()).toBe(true);
    dismiss(screen.getByRole('alert').textContent!);
    fireEvent.keyDown(item('Chapter 2'), { key: 'F2' });
    await snap.release();
    await pass(0);
    expect(boxFor('Chapter 2')).not.toBeNull(); // nor is the name being typed now entered for the writer
    fireEvent.keyDown(boxFor('Chapter 2')!, { key: 'Escape' });
    expect(win.destroy).not.toHaveBeenCalled();
    expect(writable()).toBe(true);
  });

  it('a close still held by a name is over once a later one could not close the window', async () => {
    const snap = gated('take_snapshot');
    const renames = heldRenames();
    const { user } = await setup({ ...snap.over, rename_node: renames.rename_node });
    win.destroy.mockImplementation(refuse);
    await user.type(bodyBox(), '!');
    snap.hold();
    slowClock();
    await ask();
    fireEvent.keyDown(item('Chapter 2'), { key: 'F2' });
    fireEvent.change(boxFor('Chapter 2')!, { target: { value: 'Harbour' } });
    await snap.release();
    await pass(7000);
    await ask(1000);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual([t('error.Locked')]);
    await act(async () => { renames.jobs[0].ok(); });
    await pass(0);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(writable()).toBe(true);
  });

  it('a window that refuses an old close late does not open the item to typing under a newer one', async () => {
    const destroy = heldDestroy();
    await setup();
    slowClock();
    await ask();
    await pass(7000);
    const first = destroy.fail;
    await ask(500);
    await act(async () => { first(); });
    expect(writable()).toBe(false);
    expect(alerts()).not.toContain(t('error.Locked'));
  });

  it('an old close that is answered late does not stop a newer one', async () => {
    let first: (() => void) | undefined;
    win.destroy.mockImplementation(() => new Promise<void>((done) => { first ??= done; }));
    await setup({ rename_node: () => new Promise(() => {}) });
    slowClock();
    await ask();
    fireEvent.keyDown(item('Chapter 2'), { key: 'F2' });
    fireEvent.change(boxFor('Chapter 2')!, { target: { value: 'Harbour' } });
    await pass(7000);
    await ask(500);
    expect(win.destroy).toHaveBeenCalledTimes(1); // the newer one waits for the name
    await act(async () => { first!(); });
    await pass(500);
    expect(win.destroy).toHaveBeenCalledTimes(2);
  });

  it('a name half entered in the tree is sent by the close', async () => {
    const { calls, user } = await setup();
    await rename(user, 'Chapter 2', 'Harbour');
    await act(close);
    expect(renamed(calls)).toEqual(['Harbour']);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a name half entered during the closing snapshot is sent before the window goes', async () => {
    const snap = gated('take_snapshot');
    const { calls, user } = await setup(snap.over);
    await user.type(bodyBox(), '!');
    snap.hold();
    let closed!: Promise<void>;
    await act(async () => { closed = close(); });
    await rename(user, 'Chapter 2', 'Harbour');
    await snap.release();
    await act(() => closed);
    expect(renamed(calls)).toEqual(['Harbour']);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('another name half entered after the message is saved by the calm request that quits over a stuck step', async () => {
    const { calls, user } = await setupProfile({ rename_node: () => new Promise(() => {}) });
    await rename(user, 'Chapter 2', 'Harbour{Enter}');
    slowClock();
    await ask();
    await pass(7000);
    let kept: string[][] = [];
    win.destroy.mockImplementation(async () => { kept = sent(calls, 'save_profile_facts').map((c) => c.args.names.other); });
    fireEvent.change(screen.getByPlaceholderText(t('profile.addName')), { target: { value: 'Aninhas' } });
    await ask(1000);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(kept).toEqual([['Aninhas']]);
  });

  it.each(['title', 'tree'])('quitting without refused text still waits for a name entered in the %s', async (where) => {
    const renames = heldRenames();
    const { calls, user } = await setup({ rename_node: renames.rename_node, save_document: refuse });
    await user.type(bodyBox(), '!');
    if (where === 'tree') await rename(user, 'Chapter 2', 'Storm');
    slowClock();
    await ask();
    expect(alerts()).toContain(t('editor.closeBlocked'));
    if (where === 'title') fireEvent.change(titleField(), { target: { value: 'Storm' } });
    await pass(2000);
    await ask(100);
    expect(renamed(calls)).toEqual(['Storm']);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(writable()).toBe(false); // it is quitting: nothing typed now could be saved
    await act(async () => { renames.jobs[0].ok(); });
    await pass(100);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a name refused while quitting without refused text stops the close once', async () => {
    const renames = heldRenames();
    const { user } = await setup({ rename_node: renames.rename_node, save_document: refuse });
    await user.type(bodyBox(), '!');
    slowClock();
    await ask();
    fireEvent.change(titleField(), { target: { value: 'Storm' } });
    await pass(2000);
    await ask(100);
    await act(async () => { renames.jobs[0].fail(); });
    await pass(100);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts().join()).toContain('Storm');
    expect(writable()).toBe(true);
    await pass(2000);
    await ask(100);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('a name that never answers while quitting without refused text does not hold the window for ever', async () => {
    const { user } = await setup({ rename_node: () => new Promise(() => {}), save_document: refuse });
    await user.type(bodyBox(), '!');
    slowClock();
    await ask();
    fireEvent.change(titleField(), { target: { value: 'Storm' } });
    await pass(2000);
    await ask(5000);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(alerts()).toContain(t('editor.closeWaiting'));
    await pass(2000);
    await ask(1000);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it.each(['save_document', 'take_snapshot'])('a named snapshot stopped by a refused %s says it was not taken and keeps its name', async (cmd) => {
    let refuse = true;
    const { calls, user } = await setup({ [cmd]: () => (refuse ? Promise.reject({ code: 'Locked', detail: '' }) : null) });
    const nameBox = () => screen.getByRole('textbox', { name: t('snapshot.nameLabel') }) as HTMLInputElement;
    await user.type(bodyBox(), '!');
    await act(() => runCommand('snapshot.save'));
    await user.keyboard('Before{Enter}');
    await frames();
    expect(screen.getAllByRole('alert').some((a) => a.textContent!.includes(t('snapshot.notTaken', { name: 'Before', reason: '' }).trim()))).toBe(true);
    refuse = false;
    await act(() => runCommand('snapshot.save'));
    expect(nameBox().value).toBe('Before');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByText(t('snapshot.saved'))).toBeTruthy());
    expect(sent(calls, 'take_snapshot').pop()!.args.kind).toEqual({ kind: 'named', name: 'Before' });
    await act(() => runCommand('snapshot.save'));
    expect(nameBox().value).toBe('');
  });

  it.each(['editor.toggleMode', 'panel.toggle'])('%s does nothing behind a dialog', async (id) => {
    const calls = mock({ links_to: () => [], project_view: () => ({ panelOpen: true, recent: [] }) });
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    await screen.findByRole('complementary', { name: t('panel.name') });
    await act(() => runCommand('snapshot.save'));
    await act(() => runCommand(id));
    expect(screen.getByRole('tree')).toBeTruthy();
    expect(sent(calls, 'set_panel_open')).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: t('snapshot.nameLabel') }));
  });

  it('the name of a snapshot that failed is kept for its own item only', async () => {
    mock({ take_snapshot: () => Promise.reject({ code: 'Locked', detail: '' }) });
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    const box = () => screen.getByRole('textbox', { name: t('snapshot.nameLabel') }) as HTMLInputElement;
    await screen.findByRole('heading', { name: 'Title d1' });
    await act(() => runCommand('snapshot.save'));
    await user.keyboard('Before{Enter}');
    await screen.findByRole('alert');
    await user.click(item('Chapter 2'));
    await user.click(item('Chapter 2'));
    await screen.findByRole('heading', { name: 'Title d2' });
    await act(() => runCommand('snapshot.save'));
    expect(box().value).toBe('');
  });

  it('Ctrl+E from the title goes on to the text, as Write hides the title', async () => {
    mock();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    act(() => screen.getByRole('textbox', { name: 'Title' }).focus());
    ctrlE();
    await frames();
    expect(document.activeElement).toBe(bodyBox());
  });

  it.each([['Revise', false], ['Write', true]])('Escape in the Move dialog gives the focus back, in %s', async (_, write) => {
    mock();
    const user = userEvent.setup();
    render(<Project opened={opened()} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Title d1' });
    item('Chapter 1').focus();
    if (write) ctrlE();
    await act(() => runCommand('project.moveToFolder'));
    await user.keyboard('{Escape}');
    await frames();
    expect(screen.queryByRole('dialog', { name: t('move.title') })).toBeNull();
    expect(document.activeElement).toBe(write ? bodyBox() : item('Chapter 1'));
  });

  it('a link whose panel could not come up leaves nothing behind in the panel', async () => {
    let done: (() => void) | undefined;
    mock({ ...noPanel, read_document: readLinked, links_to: () => [], save_document: () => new Promise((ok) => { done = () => ok(null); }) }, linkTree);
    const user = userEvent.setup();
    render(<Project opened={opened({ tree: linkTree() })} onBack={vi.fn()} />);
    await screen.findByText('Tomás');
    await user.type(bodyBox(), '!');
    await act(async () => { fireEvent.click(links()[0], { ctrlKey: true }); });
    await act(() => runCommand('switcher.open'));
    await act(async () => { done!(); });
    await user.keyboard('{Escape}');
    await frames();
    await act(() => runCommand('panel.toggle'));
    await frames();
    expect(screen.getByRole('complementary', { name: t('panel.name') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('panel.open') })).toBeNull();
  });
});
