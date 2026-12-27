// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { handleShortcut, listCommands, registerCommand, runCommand } from '../app/commands';
import type { OpenedProject, TreeNode } from '../app/core';
import { t } from '../i18n/en';
import { expectDesignRules } from '../test/designRules';
import Project from './Project';

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {}, destroy: async () => {} }),
}));

// As App does, so a key that the switcher lets through really reaches the commands.
const onKey = (e: KeyboardEvent) => { if (handleShortcut(e)) e.preventDefault(); };
beforeEach(() => window.addEventListener('keydown', onKey));
afterEach(() => { window.removeEventListener('keydown', onKey); cleanup(); clearMocks(); vi.unstubAllGlobals(); });

const doc = (id: string, title: string, over: Partial<TreeNode> = {}): TreeNode => ({ id, title, kind: 'document', children: [], ...over });
const tree = (): TreeNode[] => [
  { id: 'f1', title: 'Manuscript', kind: 'folder', children: [doc('d1', '2 · Inês'), doc('d2', '3 · The night ferry'), doc('gone', '', { kind: 'missing' })] },
  { id: 'f2', title: 'Places', kind: 'folder', children: [doc('p1', 'Vila do Cais', { itemType: 'profile', profileKind: 'place' })] },
];
const noReport = { found: [], missing: [], duplicates: [], copies: [], conflicts: [], recreated: [] };
const opened: OpenedProject = { id: 'p', name: 'The Harbour', path: 'D:/h', sync: null, tree: tree(), report: noReport, firstDocument: 'd1' };
const HEADINGS = [{ text: 'Ferry crossings', nth: 0 }, { text: 'Ferry crossings', nth: 1 }];
const BODY = 'Intro\n\n## Ferry crossings\n\nOne\n\n## Ferry crossings\n\nTwo';

type Over = Record<string, (args: any) => unknown>;
function mock(over: Over = {}) {
  const calls: { cmd: string; args: any }[] = [];
  mockIPC((cmd, args: any) => {
    calls.push({ cmd, args });
    if (cmd in over) return over[cmd](args);
    if (cmd === 'project_tree') return tree();
    if (cmd === 'project_entries') return [{ id: 'p1', names: [], headings: HEADINGS }];
    if (cmd === 'project_view') return { recent: ['d1', 'deleted', 'p1', 'gone', 'd2'], panelOpen: false };
    if (cmd === 'read_document') return { title: tree().flatMap((f) => f.children).find((c) => c.id === args.id)!.title, body: args.id === 'p1' ? BODY : `Body of ${args.id}` };
    if (cmd === 'list_project_trash' || cmd === 'search_project') return [];
    return null;
  });
  return calls;
}

const bodyText = () => document.querySelector<HTMLElement>('.editor-body .ProseMirror, .editor-body')!;
const dialog = () => screen.getByRole('dialog', { name: t('switcher.label') });
const box = () => within(dialog()).getByRole('combobox');
const rows = () => within(dialog()).queryAllByRole('option').map((o) => o.textContent);
const key = (k: string, more: object = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...more });
const ctrlO = () => key('o', { ctrlKey: true });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const sent = (calls: { cmd: string; args: any }[], cmd: string) => calls.filter((c) => c.cmd === cmd);

// A window as narrow as these widths.
const media = (...widths: string[]) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: widths.some((w) => q.includes(w)), addEventListener: () => {}, removeEventListener: () => {} }));
const treeRow = (name: string) => screen.getByRole('treeitem', { name });
const panel = () => screen.getByRole('dialog', { name: t('panel.name') });
const newFolder = () => [...tree(), { id: 'f9', title: 'Untitled', kind: 'folder' as const, children: [] }];
const option = (name: string) => within(dialog()).getByRole('option', { name });
const lit = () => within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')!.textContent;
async function start(over: Over = {}) {
  const calls = mock(over);
  const view = render(<Project opened={opened} onBack={vi.fn()} />);
  await screen.findByRole('heading', { name: '2 · Inês' });
  await waitFor(() => expect(document.activeElement?.closest('.editor-body')).toBeTruthy());
  return { calls, view };
}
async function openBox() {
  ctrlO();
  await waitFor(() => expect(document.activeElement).toBe(box()));
}
const headingAt = () => {
  const at = window.getSelection()!.anchorNode!;
  return (at instanceof Element ? at : at.parentElement)!.closest('h2');
};

it('shows what was opened last, newest first, without the open item or items that are gone', async () => {
  const { view } = await start();
  await openBox();
  await waitFor(() => expect(rows()).toEqual(['PlaceVila do CaisPlaces', '3 · The night ferryManuscript']));
  expect(within(dialog()).getByText(t('switcher.recent'))).toBeTruthy();
  expect(within(dialog()).getByRole('listbox').getAttribute('aria-label')).toBe(t('switcher.recent'));
  expect(box().getAttribute('placeholder')).toBe(t('switcher.label'));
  expectDesignRules(view.container);
});

it('says so when nothing was opened before, and when nothing matches', async () => {
  await start({ project_view: () => ({ recent: ['d1'], panelOpen: false }) });
  await openBox();
  expect(await within(dialog()).findAllByText(t('switcher.noRecent'))).not.toHaveLength(0);
  type('zzz');
  expect(await within(dialog()).findAllByText(t('search.none', { query: 'zzz' }))).not.toHaveLength(0);
  type('> zzz');
  expect(await within(dialog()).findAllByText(t('switcher.noCommand', { query: 'zzz' }))).not.toHaveLength(0);
  key('Enter');
  expect(dialog()).toBeTruthy();
});

it('lists titles and then headings, and says how many', async () => {
  await start();
  await openBox();
  type('fer');
  await waitFor(() => expect(rows()).toHaveLength(3));
  expect(rows()).toEqual([
    '3 · The night ferryManuscript',
    `HeadingFerry crossings${t('switcher.headingIn', { title: 'Vila do Cais' })}`,
    `HeadingFerry crossings${t('switcher.headingIn', { title: 'Vila do Cais' })}`,
  ]);
  const live = dialog().querySelector('[aria-live="polite"]')!;
  await waitFor(() => expect(live.textContent).toBe(t('list.count', { n: 3 })));
  type('ines');
  expect(rows()).toEqual(['2 · InêsManuscript']);
  expect(dialog().querySelector('mark')!.textContent).toBe('Inês');
});

it('shows at most 20 rows, and a very long heading does not stall it', async () => {
  const long = 'ab '.repeat(3000);
  await start({ project_entries: () => [{ id: 'p1', names: [], headings: [...Array.from({ length: 30 }, (_, nth) => ({ text: long, nth })), { text: '', nth: 0 }] }] });
  await openBox();
  type('a');
  await waitFor(() => expect(rows().length).toBeGreaterThan(5));
  expect(rows()).toHaveLength(20);
  const before = performance.now();
  type('ab'.repeat(40) + 'x');
  type('a'.repeat(60) + 'b');
  expect(performance.now() - before).toBeLessThan(5000);
});

it('Enter opens the chosen item', async () => {
  const { calls } = await start();
  await openBox();
  type('night');
  key('Enter');
  expect(await screen.findByRole('heading', { name: '3 · The night ferry' })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
  expect(sent(calls, 'read_document').slice(-1)[0].args.id).toBe('d2');
  await waitFor(() => expect(document.activeElement?.closest('.editor-body')).toBeTruthy());
});

it('a heading row opens its item at that heading, the second of two equal ones too', async () => {
  await start();
  await openBox();
  type('crossings');
  await waitFor(() => expect(rows()).toHaveLength(2));
  key('ArrowDown');
  expect(within(dialog()).getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true');
  expect(box().getAttribute('aria-activedescendant')).toBe(within(dialog()).getAllByRole('option')[1].id);
  key('Enter');
  await screen.findByRole('heading', { name: 'Vila do Cais' });
  await waitFor(() => expect(headingAt()).toBeTruthy());
  expect(headingAt()).toBe(bodyText().querySelectorAll('h2')[1]);
});

it('a heading that is gone opens its item without complaint', async () => {
  await start({ project_entries: () => [{ id: 'p1', names: [], headings: [{ text: 'Old name', nth: 0 }] }] });
  await openBox();
  type('old');
  await waitFor(() => expect(rows()).toHaveLength(1));
  key('Enter');
  expect(await screen.findByRole('heading', { name: 'Vila do Cais' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a click chooses, and a press outside closes', async () => {
  await start();
  const before = document.activeElement;
  await openBox();
  fireEvent.mouseDown(dialog().parentElement!);
  expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
  expect(document.activeElement).toBe(before);
  await openBox();
  type('vila');
  fireEvent.click(within(dialog()).getByRole('option'));
  expect(await screen.findByRole('heading', { name: 'Vila do Cais' })).toBeTruthy();
});

it('a failed save keeps the item and shows the banner', async () => {
  const { calls } = await start({ save_document: () => { throw { code: 'Locked', detail: '' }; } });
  await userEvent.setup().keyboard('x');
  const before = document.activeElement;
  await openBox();
  type('night');
  key('Enter');
  expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  expect(screen.getByRole('heading', { name: '2 · Inês' })).toBeTruthy();
  expect(sent(calls, 'read_document')).toHaveLength(1);
  expect(document.activeElement).toBe(before);
});

it('a choice made while the app is busy does nothing', async () => {
  let release = () => {};
  const { calls } = await start({ rename_node: () => new Promise((done) => { release = () => done(null); }) });
  fireEvent.click(treeRow('Places'));
  treeRow('Places').focus();
  key('F2');
  fireEvent.change(document.activeElement!, { target: { value: 'Lands' } });
  // The name box keeps keys to itself; opened from outside it, the box takes its focus and so renames on the way.
  fireEvent.keyDown(document.body, { key: 'o', ctrlKey: true });
  await waitFor(() => expect(sent(calls, 'rename_node')).toHaveLength(1));
  type('night');
  key('Enter');
  type('> snapshots');
  key('Enter');
  expect(dialog()).toBeTruthy();
  expect(sent(calls, 'list_snapshots')).toHaveLength(0);
  expect(sent(calls, 'read_document')).toHaveLength(1);
  release();
});

it('> lists the commands that could run, with shortcuts, without itself', async () => {
  await start();
  await openBox();
  type('>');
  const all = rows();
  expect(all).toContain(`${t('search.label')}Ctrl+Shift+F`);
  expect(all).toContain(`${t('command.toggleMode')}Ctrl+E`);
  expect(all.join()).toContain(t('command.library'));
  expect(all.join()).not.toContain(t('switcher.label'));
  expect(all).toEqual([...all].sort((a, b) => a!.localeCompare(b!)));
  type('> s');
  expect(rows().slice(0, 4).map((r) => r!.replace(/Ctrl.*/, ''))).toEqual([t('snapshot.save'), t('search.label'), t('panel.name'), t('snapshot.list')]);
});

it('command names read well', async () => {
  await start();
  for (const c of listCommands()) expect(t(c.label)).not.toMatch(/Ctrl\+|‹/);
});

it('leaves out what was not enabled when it opened', async () => {
  await start();
  const enabled = vi.fn(() => false);
  const off = registerCommand({ id: 'test.off', label: 'command.moveUp', enabled, run: () => {} });
  (screen.getByRole('button', { name: t('search.label') })).focus();
  await openBox();
  type('>');
  off();
  expect(rows()).not.toContain(t('command.moveUp'));
  expect(rows()).not.toContain(t('command.link')); // the text did not have the focus
});

it('runs Search the project, after closing, though it is off while a dialog is up', async () => {
  await start();
  await openBox();
  type('> search');
  key('Enter');
  expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: t('search.label') })));
});

it('runs Link with the focus back in the text', async () => {
  await start();
  await openBox();
  type('> link');
  key('Enter');
  expect(await screen.findByRole('combobox', { name: t('picker.label') })).toBeTruthy();
});

it('a command that fails shows its message in the banner', async () => {
  await start();
  const off = registerCommand({ id: 'test.fail', label: 'command.moveUp', run: async () => { throw new Error('boom'); } });
  await openBox();
  type('> move up');
  key('Enter');
  expect(await screen.findByRole('alert')).toBeTruthy();
  off();
});

it.each(['command.newFolder', 'command.rename'] as const)('%s from Write mode shows the tree to name it in', async (label) => {
  await start({ create_folder: () => 'f9', project_tree: () => [...tree(), { id: 'f9', title: 'Untitled', kind: 'folder', children: [] }] });
  key('e', { ctrlKey: true });
  expect(screen.queryByRole('tree')).toBeNull();
  await openBox();
  type(`> ${t(label)}`);
  key('Enter');
  await waitFor(() => expect(document.activeElement?.closest('[role="tree"]')).toBeTruthy());
  expect(document.activeElement?.tagName).toBe('INPUT');
});

it('Escape gives the text back its cursor and selection, in Revise and in Write', async () => {
  await start();
  for (const mode of ['revise', 'write']) {
    if (mode === 'write') key('e', { ctrlKey: true });
    await waitFor(() => expect(document.activeElement?.closest('.editor-body')).toBeTruthy());
    const text = document.activeElement as HTMLElement;
    window.getSelection()!.setBaseAndExtent(text.querySelector('p')!.firstChild!, 2, text.querySelector('p')!.firstChild!, 6);
    fireEvent(document, new Event('selectionchange'));
    await openBox();
    key('Escape');
    expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
    expect(document.activeElement).toBe(text);
    await waitFor(() => expect(window.getSelection()!.toString()).toBe('dy o'));
  }
});

it('Escape closes only the switcher, not search or the panel under it', async () => {
  await start();
  key('e', { ctrlKey: true }); // Write: search and the panel lie over the page
  key('F', { ctrlKey: true, shiftKey: true });
  const search = screen.getByRole('textbox', { name: t('search.label') });
  await openBox();
  key('Escape');
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole('dialog', { name: t('search.label') })).toBeTruthy();
});

it('no shortcut acts behind it, and a second Ctrl+O keeps the first place to go back to', async () => {
  await start();
  const before = document.activeElement;
  await openBox();
  for (const [k, more] of [['o', {}], ['F', { shiftKey: true }], ['\\', {}], ['e', {}], ['k', {}]] as const) {
    expect(key(k, { ctrlKey: true, ...more })).toBe(false); // kept from the webview too
  }
  // Also when something took the focus out of the box.
  (document.activeElement as HTMLElement).blur();
  expect(fireEvent.keyDown(document.body, { key: 'e', ctrlKey: true })).toBe(false);
  expect(screen.getAllByRole('combobox')).toHaveLength(1);
  expect(screen.queryByRole('search')).toBeNull();
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.getByRole('tree')).toBeTruthy();
  fireEvent.keyDown(box(), { key: 'Escape' });
  expect(document.activeElement).toBe(before);
});

it('Enter and Escape that end a composition do nothing', async () => {
  const { calls } = await start();
  await openBox();
  type('night');
  key('Enter', { isComposing: true });
  key('Escape', { isComposing: true });
  expect(dialog()).toBeTruthy();
  expect(sent(calls, 'read_document')).toHaveLength(1);
});

it('keeps the focus when something behind it takes it late', async () => {
  await start();
  await openBox();
  screen.getByRole('button', { name: t('search.label') }).focus();
  expect(document.activeElement).toBe(box());
});

it('an Escape that ends a composition reaches nothing under the box', async () => {
  await start();
  key('e', { ctrlKey: true });
  key('F', { ctrlKey: true, shiftKey: true });
  await openBox();
  key('Escape', { isComposing: true });
  key('Escape', { keyCode: 229 });
  expect(dialog()).toBeTruthy();
  expect(screen.getByRole('dialog', { name: t('search.label') })).toBeTruthy();
});

it('Escape leaves the floating panel open', async () => {
  await start();
  key('e', { ctrlKey: true });
  key('\\', { ctrlKey: true });
  await waitFor(() => expect(document.activeElement).toBe(panel()));
  await openBox();
  key('Escape');
  expect(document.activeElement).toBe(panel());
});

it('Escape leaves the drawer open', async () => {
  media('720', '1100');
  await start();
  fireEvent.click(screen.getByRole('button', { name: t('project.showTree') }));
  const drawer = screen.getByRole('dialog', { name: t('project.nav') });
  await openBox();
  key('Escape');
  expect(screen.getByRole('dialog', { name: t('project.nav') })).toBe(drawer);
  expect(document.activeElement).toBe(drawer);
});

it('no two commands share a shortcut', async () => {
  await start();
  const all = listCommands().flatMap((c) => (c.shortcut ? [c.shortcut.toLowerCase()] : []));
  expect(all.length).toBeGreaterThan(5);
  expect(new Set(all).size).toBe(all.length);
});

it('a command that needs no tree leaves search where it is', async () => {
  await start();
  key('F', { ctrlKey: true, shiftKey: true });
  const search = screen.getByRole('textbox', { name: t('search.label') });
  await openBox();
  type('> move down');
  key('Enter');
  expect(screen.getByRole('textbox', { name: t('search.label') })).toBe(search);
  expect(document.activeElement).toBe(search);
});

it.each(['command.newFolder', 'command.rename'] as const)('%s in a narrow window opens the drawer to name it in', async (label) => {
  media('720', '1100');
  await start({ create_folder: () => 'f9', project_tree: newFolder });
  expect(screen.queryByRole('tree')).toBeNull();
  await openBox();
  type(`> ${t(label)}`);
  key('Enter');
  await waitFor(() => expect(document.activeElement?.closest('[role="tree"]')).toBeTruthy());
  expect(document.activeElement?.tagName).toBe('INPUT');
});

const ON_ROW = ['command.trash', 'command.moveUp', 'command.moveDown', 'command.moveToFolder', 'command.rename'] as const;

it('a command on the selected row names that row, and acts on it', async () => {
  const { calls } = await start();
  fireEvent.click(treeRow('Manuscript')); // folds it, and selects it, while d1 stays open
  await openBox();
  type('> move to trash');
  expect(option(`${t('command.trash')} · Manuscript`)).toBeTruthy();
  key('Enter');
  await waitFor(() => expect(sent(calls, 'trash_node')).toHaveLength(1));
  expect(sent(calls, 'trash_node')[0].args.id).toBe('f1');
});

it('names every command on the selected row, filtering on its own words only', async () => {
  await start();
  fireEvent.click(treeRow('3 · The night ferry'));
  await screen.findByRole('heading', { name: '3 · The night ferry' });
  await openBox();
  type('>');
  for (const label of ['command.trash', 'command.moveUp', 'command.moveToFolder', 'command.rename'] as const) {
    expect(option(`${t(label)} · 3 · The night ferry`)).toBeTruthy();
  }
  expect(option(t('command.newFolder'))).toBeTruthy(); // not on the row itself
  type('> ferry');
  expect(rows()).toHaveLength(0);
});

it.each([['a missing item', 'gone'], ['nothing', null]])('offers no command on a row when %s is selected', async (_, id) => {
  if (id) {
    await start();
    fireEvent.click(document.querySelector(`[data-id="${id}"]`)!);
    screen.getByRole('button', { name: t('search.label') }).focus();
  } else {
    mock();
    render(<Project opened={{ ...opened, firstDocument: null }} onBack={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: t('project.newNote') }).disabled).toBe(false));
  }
  await openBox();
  type('>');
  const all = rows().join('|');
  for (const label of ON_ROW) expect(all).not.toContain(t(label));
  expect(all).toContain(t('command.newFolder'));
});

it.each(['command.newFolder', 'command.rename', 'command.newDocument', 'command.newNote', 'command.newPlace'] as const)(
  '%s puts the floating panel away, so the name box shows', async (label) => {
    for (const widths of [['1100'], ['720', '1100']]) {
      media(...widths);
      await start({ create_folder: () => 'f9', create_document: () => 'f9', create_note: () => 'd2', create_profile: () => 'd2', project_tree: newFolder });
      key('\\', { ctrlKey: true });
      await waitFor(() => expect(document.activeElement).toBe(panel()));
      await openBox();
      type(`> ${t(label)}`);
      key('Enter');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: t('panel.name') })).toBeNull());
      if (label !== 'command.newNote' && label !== 'command.newPlace') {
        await waitFor(() => expect(document.activeElement?.closest('[role="tree"]')).toBeTruthy());
      }
      cleanup();
      clearMocks();
    }
  });

it('does not open while the app is busy', async () => {
  let release = () => {};
  const { calls } = await start({ create_note: () => new Promise((done) => { release = () => done('d2'); }) });
  fireEvent.click(screen.getByRole('button', { name: t('project.newNote') }));
  await waitFor(() => expect(sent(calls, 'create_note')).toHaveLength(1));
  ctrlO();
  expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
  release();
});

it('is gone when the view changes', async () => {
  await start();
  await openBox();
  await act(() => runCommand('project.showTrash'));
  fireEvent.click(await screen.findByRole('button', { name: t('trash.backToProject') }));
  await screen.findByRole('tree');
  expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
});

it('a held Enter chooses once and types nothing into the text', async () => {
  const { calls } = await start();
  await openBox();
  type('night');
  key('Enter', { repeat: true });
  expect(dialog()).toBeTruthy();
  key('Enter');
  expect(screen.queryByRole('dialog', { name: t('switcher.label') })).toBeNull();
  expect(key('Enter', { repeat: true })).toBe(false);
  fireEvent.keyUp(document.activeElement!, { key: 'Enter' });
  await screen.findByRole('heading', { name: '3 · The night ferry' });
  expect(sent(calls, 'read_document')).toHaveLength(2);
  expect(fireEvent.keyDown(document.body, { key: 'Enter', repeat: true })).toBe(true); // let go of again
});

// [name, shown at first, shown after the reload, arrows pressed, highlighted then]
it.each([
  ['is on the first row, a newer item too, when none was chosen', ['p1'], ['d2', 'p1'], [], '3 · The night ferry'],
  ['stays on the chosen item', ['p1'], ['d2', 'p1'], ['ArrowDown'], 'Vila do Cais'],
  ['goes to the first row when the chosen item is gone', ['p1', 'd2'], ['d2'], ['ArrowDown', 'ArrowUp'], '3 · The night ferry'],
])('when the rows change under it, the highlight %s', async (_, first, later, arrows, expected) => {
  let answer = (_v: unknown) => {};
  let asked = 0;
  await start({ project_view: () => (++asked < 3 ? { recent: first, panelOpen: false } : new Promise((done) => { answer = done; })) });
  await openBox();
  await waitFor(() => expect(lit()).toContain('Vila do Cais'));
  key('Escape');
  await openBox(); // shows what it had, then what has changed since
  for (const arrow of arrows) key(arrow);
  expect(lit()).toContain('Vila do Cais');
  await waitFor(() => expect(asked).toBeGreaterThan(2));
  await act(async () => { answer({ recent: later, panelOpen: false }); });
  await waitFor(() => expect(rows()[0]).toContain('3 · The night ferry'));
  expect(lit()).toContain(expected);
});

it('cuts a long heading between letters, not through one', async () => {
  await start({ project_entries: () => [{ id: 'p1', names: [], headings: [{ text: `${'x'.repeat(199)}😀tail`, nth: 0 }] }] });
  await openBox();
  type('xxx');
  await waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain('x😀heading in');
});

it('calls the Trash view by what it does', async () => {
  await start();
  await openBox();
  type('> trash');
  expect(option(t('command.showTrash'))).toBeTruthy();
  expect(screen.getByRole('button', { name: t('project.trashLink', { n: 0 }), hidden: true })).toBeTruthy();
});

// No layout in jsdom, so the rules are read: the title of the item a command acts on is never cut short.
it('lets the named item wrap rather than cutting it', async () => {
  const css = readFileSync('src/theme.css', 'utf8');
  const rule = (selector: string) => css.split(/\r?\n/).find((line) => line.startsWith(`${selector} {`)) ?? '';
  expect(rule('.qsw .qs-row')).toContain('overflow-wrap: anywhere');
  expect(rule('.qsw .qs-row')).toContain('white-space: normal');
  expect(rule('.qsw .qs-row')).not.toContain('ellipsis');
  await start();
  await openBox();
  type('> move to trash');
  expect(within(dialog()).getByRole('option').classList).toContain('qs-wraps');
});
