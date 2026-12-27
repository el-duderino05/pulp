// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Entry } from '../app/core';
import { normalizeDoc, serializeBody } from '../markdown';
import { rank } from '../screens/useEntries';
import { expectDesignRules } from '../test/designRules';
import Editor, { type EditorHandle } from './Editor';
import { listHeight } from './LinkPicker.tsx';
import type { LinkChoice, LinkHost } from './links';

const ANA = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const INES = '01ARZ3NDEKTSV4RRFFQ69G5FA1';
const ALONE = '01ARZ3NDEKTSV4RRFFQ69G5FA2';
const RUI = '01ARZ3NDEKTSV4RRFFQ69G5FA3';
const person = (id: string, title: string): LinkChoice => ({ id, title, folder: 'Characters', itemType: 'profile', profileKind: 'character' });

afterEach(() => { cleanup(); clearMocks(); });

async function mount(body: string, { names = {}, recent = [] as string[] }: { names?: Record<string, string[]>; recent?: string[] } = {}) {
  mockIPC(() => null);
  const items = new Map([
    [ALONE, { id: ALONE, title: '5 · Ana alone', folder: 'Manuscript' }],
    [ANA, person(ANA, 'Ana Ferreira')],
    [INES, person(INES, 'Inês Santana')],
  ] as [string, LinkChoice][]);
  const entries = new Map(Object.entries(names).map(([id, own]) => [id, { id, names: own, headings: [] } as Entry]));
  let made!: (id: string | null) => void;
  const links = {
    find: (id: string) => items.get(id) ?? null,
    show: vi.fn(),
    openWeb: vi.fn(),
    choices: (query: string) => rank(items, entries, recent, query),
    load: vi.fn(async () => {}),
    create: vi.fn<LinkHost['create']>(() => new Promise((resolve) => { made = resolve; })),
  };
  const handle = createRef<EditorHandle>();
  let editor!: TiptapEditor;
  const { container, unmount } = render(
    <Editor ref={handle} project="p1" id="d1" doc={{ title: 'T', body: body.trimEnd() }} links={links} onState={() => {}} onEdited={() => {}}
      onWords={() => {}} onRename={async () => {}} onReady={(e) => { editor = e; }} />,
  );
  await waitFor(() => expect(editor).toBeDefined());
  act(() => { editor.view.focus(); editor.commands.setTextSelection(editor.state.doc.content.size - 1); });
  const insert = (text: string, at?: number) => act(() => editor.view.dispatch(editor.state.tr.insertText(text, at ?? editor.state.selection.from, at ?? editor.state.selection.to)));
  // A space at the end is not Pulp Markdown, so it is typed.
  if (/\S $/.test(body)) insert(' ');
  return {
    editor, container, links, unmount, insert,
    handle: () => handle.current!,
    // One letter at a time, as the keyboard sends them.
    type: (text: string) => { for (const letter of text) insert(letter); },
    text: () => serializeBody(normalizeDoc(editor.getJSON() as never)).trimEnd(),
    cursor: (from: number, to = from) => act(() => { editor.view.focus(); editor.commands.setTextSelection({ from, to }); }),
    key: (key: string, init: KeyboardEventInit = {}) =>
      fireEvent.keyDown(editor.view.dom, { key, code: key, keyCode: { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Backspace: 8 }[key], ...init }),
    box: () => act(() => handle.current!.link()),
    made: async (id: string | null) => { await act(async () => made(id)); },
  };
}
const list = () => screen.queryByRole('listbox', { name: 'Link to' });
const options = () => within(list()!).getAllByRole('option').map((o) => o.querySelector('.picker-title')!.textContent);
const chosen = () => within(list()!).getByRole('option', { selected: true }).querySelector('.picker-title')!.textContent;
const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Link to' });
const said = () => document.querySelector('[aria-live="polite"][aria-atomic="true"]')!.textContent;
const ana = `[Ana Ferreira](pulp:${ANA})`;
const FOUR = ['New character “Rui”', 'New place “Rui”', 'New item “Rui”', 'New note “Rui”'];

describe('[[ in the text', () => {
  it('[[ opens the list and typing filters it', async () => {
    const m = await mount('He nodded to ', { recent: [INES] });
    m.type('[');
    expect(list()).toBeNull();
    m.type('[');
    expect(options()).toEqual(['Inês Santana']); // opened last
    expect(m.links.load).toHaveBeenCalledTimes(1);
    m.type('an');
    expect(options()).toEqual(['Ana Ferreira', '5 · Ana alone', 'Inês Santana']);
    expect(within(list()!).getAllByRole('option')[0].querySelector('b')!.textContent).toBe('An');
    expect(within(list()!).getAllByRole('option')[0].textContent).toContain('Characters');
    expectDesignRules(m.container);
    m.key('ArrowDown');
    expect(chosen()).toBe('5 · Ana alone');
    m.key('ArrowUp');
    m.key('ArrowUp');
    expect(chosen()).toBe('Inês Santana'); // round the end
    m.key('ArrowDown');
    expect(m.key('Enter')).toBe(false);
    expect(list()).toBeNull();
    expect(m.text()).toBe(`He nodded to ${ana}`);
    expect(m.links.load).toHaveBeenCalledTimes(1);
    m.type('.');
    expect(m.text()).toBe(`He nodded to ${ana}.`);
    act(() => { m.editor.commands.undo(); });
    expect(list()).toBeNull();
  });

  it('a click chooses too, and the text keeps the focus', async () => {
    const m = await mount('');
    m.type('[[san');
    const row = within(list()!).getByRole('option', { name: /Inês/ });
    expect(fireEvent.mouseDown(row)).toBe(false);
    fireEvent.click(row);
    expect(m.text()).toBe(`[Inês Santana](pulp:${INES})`);
    expect(m.editor.view.hasFocus()).toBe(true);
  });

  it('keeps the formatting of the words it replaces', async () => {
    const m = await mount('**He saw ana**');
    m.type('[[an');
    m.key('Enter');
    expect(m.text()).toBe(`**He saw ana${ana}**`);
  });

  it('is one step to undo', async () => {
    const m = await mount('He nodded to ');
    m.type('[[an');
    m.key('Enter');
    act(() => { m.editor.commands.undo(); });
    expect(m.editor.state.doc.textContent).toBe('He nodded to [[an');
    expect(list()).toBeNull();
  });

  it('matches other names', async () => {
    const m = await mount('', { names: { [ANA]: ['Nana'] } });
    m.type('[[nan');
    expect(options()).toEqual(['Ana Ferreira']);
    m.key('Enter');
    expect(m.text()).toBe(ana);
  });

  it('Escape leaves [[an as typed, and typing on or deleting does not reopen it', async () => {
    const m = await mount('');
    m.type('[[an');
    expect(m.key('Escape')).toBe(false);
    expect(list()).toBeNull();
    m.type('a');
    expect(list()).toBeNull();
    for (let i = 0; i < 3; i++) act(() => { const { from } = m.editor.state.selection; m.editor.view.dispatch(m.editor.state.tr.delete(from - 1, from)); });
    expect(m.editor.state.doc.textContent).toBe('[[');
    expect(list()).toBeNull();
  });

  it.each<[string, (m: Awaited<ReturnType<typeof mount>>) => void]>([
    ['the cursor moving away', (m) => m.cursor(1)],
    ['the cursor moving inside it', (m) => m.cursor(m.editor.state.selection.from - 1)],
    ['words being selected', (m) => m.cursor(m.editor.state.selection.from - 2, m.editor.state.selection.from)],
    ['a new paragraph', (m) => act(() => { m.editor.commands.splitBlock(); })],
    ['a new line', (m) => act(() => { m.editor.commands.setHardBreak(); })],
    [']]', (m) => m.type(']]')],
    ['more than 60 characters', (m) => m.type('a'.repeat(59))],
    ['deleting a bracket', (m) => act(() => { m.editor.commands.deleteRange({ from: 3, to: 6 }); })],
    ['a click elsewhere', () => { fireEvent.mouseDown(document.body); }],
    ['the focus going elsewhere', () => act(() => screen.getByRole('textbox', { name: 'Title' }).focus())],
    ['a lock', (m) => { act(() => m.handle().lock(true)); act(() => m.handle().lock(false)); }],
  ])('%s closes it', async (_name, away) => {
    const m = await mount('a ');
    m.type('[[an');
    expect(list()).toBeTruthy();
    away(m);
    expect(list()).toBeNull();
  });

  it('a second [[ starts the list again there', async () => {
    const m = await mount('');
    m.type('[[Rui went home. [[');
    m.type('ana');
    expect(options()[0]).toBe('Ana Ferreira');
    m.key('Enter');
    expect(m.editor.state.doc.textContent).toBe('[[Rui went home. Ana Ferreira');
  });

  it('a sentence after [[ closes the list at its sixth word when nothing matches', async () => {
    const m = await mount('');
    m.type('[[he went home to sleep ');
    expect(list()).toBeTruthy();
    m.type('a');
    expect(list()).toBeNull();
    m.key('Enter');
    expect(m.editor.state.doc.childCount).toBe(2);
    expect(m.links.create).not.toHaveBeenCalled();
  });

  it.each(['.', '!', '?', '…', '. '])('Enter after a sentence ending in "%s" is a new paragraph', async (end) => {
    const m = await mount('');
    m.type(`[[Rui left${end}`);
    expect(options()).toHaveLength(4);
    expect(within(list()!).queryByRole('option', { selected: true })).toBeNull();
    expect(m.editor.view.dom.hasAttribute('aria-activedescendant')).toBe(false);
    m.key('Enter');
    expect(m.links.create).not.toHaveBeenCalled();
    expect(m.editor.state.doc.childCount).toBe(2);
    expect(list()).toBeNull();
  });

  it.each([['ArrowDown', 'character'], ['ArrowUp', 'note']])('%s still chooses a row after a full stop', async (key, kind) => {
    const m = await mount('');
    m.type('[[Rui Jr.');
    m.key(key);
    m.key('Enter');
    expect(m.links.create.mock.calls).toEqual([[kind, 'Rui Jr.']]);
  });

  it('a full stop inside a name changes nothing', async () => {
    const m = await mount('');
    m.type('[[Dr. Rui');
    expect(chosen()).toBe('New character “Dr. Rui”');
  });

  it('a match is chosen also when the query ends in a full stop or has many words', async () => {
    const m = await mount('', { names: { [ANA]: ['The girl who came by sea.'] } });
    m.type('[[the girl who came by sea.');
    expect(chosen()).toBe('Ana Ferreira');
  });

  it('keeps the chosen item when the list is read again, or takes the first when it is gone', async () => {
    const m = await mount('');
    m.type('[[an');
    m.key('ArrowDown');
    const all = m.links.choices('an');
    const reread = (now: LinkChoice[]) => { m.links.choices = () => now; act(() => m.editor.view.dispatch(m.editor.state.tr)); };
    reread([all[2], all[0], all[1]]);
    expect(chosen()).toBe('5 · Ana alone');
    reread([all[2], all[0]]);
    expect(chosen()).toBe('Inês Santana');
    m.key('Enter');
    expect(m.text()).toBe(`[Inês Santana](pulp:${INES})`);
  });

  it('stays open up to 60 characters', async () => {
    const m = await mount('');
    m.type(`[[${'a'.repeat(60)}`);
    expect(list()).toBeTruthy();
  });

  it('works however the brackets arrive', async () => {
    const m = await mount('');
    const altGr = { ctrlKey: true, altKey: true };
    expect(m.key('[', altGr)).toBe(true);
    m.type('[');
    expect(m.key('[', altGr)).toBe(true);
    m.type('[a');
    expect(list()).toBeTruthy();
    m.key('Escape');
    m.insert(' ');
    m.insert('[['); // a composed insertion
    m.type('a');
    expect(list()).toBeTruthy();
  });

  it('pasting, undoing to, or loading [[ does not open it', async () => {
    const m = await mount('x \\[\\[', { recent: [ANA] });
    expect(list()).toBeNull();
    act(() => { m.editor.view.pasteText('[[', new Event('paste') as ClipboardEvent); });
    expect(m.editor.state.doc.textContent).toBe('x [[[[');
    expect(list()).toBeNull();
    m.cursor(5);
    act(() => { m.editor.commands.deleteRange({ from: 1, to: 7 }); });
    act(() => { m.editor.commands.undo(); });
    expect(m.editor.state.doc.textContent).toContain('[[');
    expect(list()).toBeNull();
  });

  it('Enter with nothing to choose is an ordinary new paragraph', async () => {
    const m = await mount('');
    m.type('[[');
    expect(list()).toBeNull();
    m.key('Enter');
    expect(m.editor.state.doc.childCount).toBe(2);
    expect(m.links.create).not.toHaveBeenCalled();
  });

  it('[[ where no link may go is only text', async () => {
    const m = await mount('');
    // No such place can be typed in today: code and other protected blocks are read-only.
    const allows = vi.spyOn(m.editor.schema.nodes.paragraph, 'allowsMarkType').mockReturnValue(false);
    m.type('[[an');
    allows.mockRestore();
    expect(list()).toBeNull();
    expect(m.editor.state.doc.textContent).toBe('[[an');
  });

  it('leaves keys with Ctrl, Shift or Alt alone', async () => {
    const m = await mount('');
    m.type('[[an');
    m.key('ArrowDown', { shiftKey: true });
    m.key('ArrowDown', { ctrlKey: true });
    expect(chosen()).toBe('Ana Ferreira');
  });

  it('works in a list item, a heading and a quote', async () => {
    const m = await mount('- [ ] one\n\n## two\n\n> three');
    const ends: number[] = [];
    m.editor.state.doc.descendants((node, pos) => { if (node.isTextblock) ends.push(pos + 1 + node.content.size); });
    for (const end of ends.reverse()) {
      m.cursor(end);
      m.type(' [[an');
      m.key('Enter');
    }
    expect(m.text()).toBe(`- [ ] one ${ana}\n\n## two ${ana}\n\n> three ${ana}`);
  });
});

describe('the Ctrl+K box', () => {
  it('Ctrl+K with text selected links those words', async () => {
    const m = await mount('The **last** man off', { recent: [ANA, INES] });
    const user = userEvent.setup();
    m.cursor(1, 13);
    m.box();
    expect(document.activeElement).toBe(field());
    expect(options()).toEqual(['Ana Ferreira', 'Inês Santana']); // opened last
    expect(m.editor.view.dom.querySelector('.link-target')).toBeTruthy(); // the words stay marked
    expectDesignRules(m.container);
    await user.keyboard('ines{Enter}');
    expect(m.text()).toBe(`[The **last** man](pulp:${INES}) off`);
    expect(list()).toBeNull();
    expect(m.editor.view.hasFocus()).toBe(true);
    act(() => { m.editor.commands.undo(); });
    expect(m.text()).toBe('The **last** man off');
  });

  it('typing on after choosing never replaces the words', async () => {
    const m = await mount('The boy ran');
    for (const [query, from, to] of [['ana', 5, 8], ['www.tides.example', 9, 12]] as const) {
      m.cursor(from, to);
      m.box();
      fireEvent.change(field(), { target: { value: query } });
      fireEvent.keyDown(field(), { key: 'Enter' });
      expect([m.editor.state.selection.from, m.editor.state.selection.to]).toEqual([to, to]);
    }
    m.type('s');
    expect(m.text()).toBe(`The [boy](pulp:${ANA}) [ran](https://www.tides.example)s`);
  });

  it('after Select all it links the text, as when it is selected by dragging', async () => {
    const m = await mount('One\n\n<div>raw</div>\n\nTwo');
    act(() => { m.editor.commands.selectAll(); });
    m.box();
    fireEvent.change(field(), { target: { value: 'ana' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(m.text()).toBe(`[One](pulp:${ANA})\n\n<div>raw</div>\n\n[Two](pulp:${ANA})`);
  });

  it('the box takes a sentence as a name', async () => {
    const m = await mount('');
    m.box();
    fireEvent.change(field(), { target: { value: 'He went home to sleep a while.' } });
    expect(chosen()).toBe('New character “He went home to sleep a while.”');
  });

  it('with nothing selected it inserts the title', async () => {
    const m = await mount('He saw ');
    const user = userEvent.setup();
    m.box();
    await user.keyboard('san{Enter}');
    m.type('!');
    expect(m.text()).toBe(`He saw [Inês Santana](pulp:${INES})!`);
  });

  it('Escape closes it, changes nothing and gives the selection back', async () => {
    const m = await mount('The last man');
    m.cursor(1, 4);
    m.box();
    expect(fireEvent.keyDown(field(), { key: 'Escape' })).toBe(false);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(m.editor.view.hasFocus()).toBe(true);
    expect([m.editor.state.selection.from, m.editor.state.selection.to]).toEqual([1, 4]);
    expect(m.text()).toBe('The last man');
  });

  it('closes when the writer clicks in the text or the editor is locked', async () => {
    const m = await mount('The last man');
    m.box();
    fireEvent.mouseDown(m.editor.view.dom);
    expect(screen.queryByRole('combobox')).toBeNull();
    m.cursor(3);
    m.box();
    act(() => m.handle().lock(true));
    act(() => m.handle().lock(false));
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('needs the focus in the text, and somewhere a link can go', async () => {
    const m = await mount('a\n\n<div>raw</div>');
    m.cursor(1);
    act(() => screen.getByRole('textbox', { name: 'Title' }).focus());
    m.box();
    expect(screen.queryByRole('combobox')).toBeNull();
    act(() => { m.editor.view.focus(); m.editor.commands.setNodeSelection(3); });
    m.box();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('brings its place into view: the writer may have scrolled away from the cursor', async () => {
    const m = await mount('The last man');
    const scrolled = vi.fn();
    m.editor.on('transaction', ({ transaction }) => scrolled(transaction.scrolledIntoView));
    m.box();
    expect(scrolled.mock.calls[0]).toEqual([true]); // the next is only the focus leaving the text
  });

  it.each([['Enter', { isComposing: true }], ['Enter', { keyCode: 229 }], ['Escape', { keyCode: 229 }]])('%s while an accent is being composed chooses nothing and closes nothing: %o', async (key, how) => {
    const m = await mount('He saw ', { recent: [ANA] });
    m.box();
    fireEvent.keyDown(field(), { key, ...how });
    expect(screen.getByRole('combobox')).toBeTruthy();
    expect(m.editor.state.doc.textContent).toBe('He saw ');
  });

  it.each([
    ['https://tides.example/1987', 'https://tides.example/1987'],
    ['www.tides.example', 'https://www.tides.example'],
    ['mailto:ana@tides.example', 'mailto:ana@tides.example'],
  ])('a web address in the box: %s', async (typed, stored) => {
    const m = await mount('See the tide tables');
    m.cursor(9, 20);
    m.box();
    fireEvent.change(field(), { target: { value: ` ${typed} ` } });
    expect(options()).toEqual(['Link to this web page']);
    expectDesignRules(m.container);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(m.text()).toBe(`See the [tide tables](${stored})`);
  });

  it('a web address with nothing selected is its own words', async () => {
    const m = await mount('See ');
    m.box();
    fireEvent.change(field(), { target: { value: 'www.tides.example' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(m.text()).toBe('See [www.tides.example](https://www.tides.example)');
  });

  it('offers no web page for file: or pulp: addresses, nor after [[', async () => {
    const m = await mount('');
    m.box();
    for (const value of ['file:///x', `pulp:${ANA}`, 'javascript:x']) {
      fireEvent.change(field(), { target: { value } });
      expect(options()).not.toContain('Link to this web page');
    }
    fireEvent.keyDown(field(), { key: 'Escape' });
    m.type('[[www.tides.example');
    expect(options()).not.toContain('Link to this web page');
  });
});

describe('making an item from the list', () => {
  it('nothing by that name: four rows, and choosing one makes it', async () => {
    const m = await mount('She asked for ');
    m.type('[[Rui ');
    expect(options()).toEqual(FOUR);
    expect(list()!.parentElement!.textContent).toContain('No item called “Rui”. Make one and link to it:');
    expectDesignRules(m.container);
    m.key('ArrowDown');
    m.key('Enter');
    expect(m.links.create.mock.calls).toEqual([['place', 'Rui']]);
    expect(list()).toBeNull();
    await m.made(RUI);
    expect(m.text()).toBe(`She asked for [Rui](pulp:${RUI})`);
  });

  it('typing goes on while the item is made', async () => {
    const m = await mount('She asked for ');
    m.type('[[Rui');
    m.key('Enter');
    m.type(', twice');
    m.insert('Then ', 1);
    m.insert('!', m.editor.state.doc.textContent.indexOf('[[') + 1); // at the very edge
    const { from } = m.editor.state.selection;
    await m.made(RUI);
    expect(m.text()).toBe(`Then She asked for \\![Rui](pulp:${RUI}), twice`);
    expect(m.editor.state.selection.from).toBe(from - 2); // the cursor stays by the same letters
    act(() => { m.editor.commands.undo(); });
    expect(m.editor.state.doc.textContent).toBe('Then She asked for ![[Rui, twice');
  });

  it('when it fails the text is untouched and the list is closed', async () => {
    const m = await mount('');
    m.type('[[Rui');
    m.key('Enter');
    await m.made(null);
    expect(m.editor.state.doc.textContent).toBe('[[Rui');
    expect(list()).toBeNull();
  });

  it.each<[string, (m: Awaited<ReturnType<typeof mount>>) => void, string]>([
    ['the words were changed', (m) => m.insert('y', 5), '[[Ruyi'],
    ['the words were deleted', (m) => act(() => { m.editor.commands.deleteRange({ from: 1, to: 6 }); }), ''],
    ['the editor was locked meanwhile', (m) => { act(() => m.handle().lock(true)); act(() => m.handle().lock(false)); }, '[[Rui'],
    ['the editor is still locked', (m) => act(() => m.handle().lock(true)), '[[Rui'],
  ])('links nothing when %s', async (_name, change, left) => {
    const m = await mount('');
    m.type('[[Rui');
    m.key('Enter');
    change(m);
    await m.made(RUI);
    expect(m.editor.state.doc.textContent).toBe(left);
    expect(m.editor.view.dom.querySelector('a')).toBeNull();
  });

  it('nothing happens once the editor is gone', async () => {
    const m = await mount('');
    m.type('[[Rui');
    m.key('Enter');
    m.unmount();
    await m.made(RUI);
  });

  it('the link still lands when the focus moved to the title, which keeps it', async () => {
    const m = await mount('');
    m.type('[[Rui');
    m.key('Enter');
    const title = screen.getByRole('textbox', { name: 'Title' });
    act(() => title.focus());
    await m.made(RUI);
    expect(m.text()).toBe(`[Rui](pulp:${RUI})`);
    expect(document.activeElement).toBe(title);
  });

  it('a second list opened meanwhile leaves the first link its place', async () => {
    const m = await mount('');
    m.type('[[Rui');
    m.key('Enter');
    m.type(' and [[an');
    expect(options()[0]).toBe('Ana Ferreira');
    await m.made(RUI);
    expect(options()[0]).toBe('Ana Ferreira');
    m.key('Enter');
    expect(m.text()).toBe(`[Rui](pulp:${RUI}) and ${ana}`);
  });

  it('from the box: typing on leaves the words and their link alone', async () => {
    const m = await mount('The boy ran');
    m.cursor(5, 8);
    m.box();
    fireEvent.change(field(), { target: { value: 'Rui' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    m.type('girl');
    await m.made(RUI);
    expect(m.text()).toBe(`The [boy](pulp:${RUI})girl ran`);
  });

  it('from the box: links nothing when the words were changed, also over two paragraphs', async () => {
    const m = await mount('The boy\n\nran off');
    const make = () => {
      m.cursor(5, 13);
      m.box();
      fireEvent.change(field(), { target: { value: 'Rui' } });
      fireEvent.keyDown(field(), { key: 'Enter' });
    };
    make();
    m.insert('u', 6);
    await m.made(RUI);
    expect(m.text()).toBe('The buoy\n\nran off');
    act(() => m.editor.view.dispatch(m.editor.state.tr.delete(6, 7)));
    make();
    await m.made(RUI);
    expect(m.text()).toBe(`The [boy](pulp:${RUI})\n\n[ran](pulp:${RUI}) off`);
  });

  it('from the box: the selected words, or the title at the cursor with typing after it', async () => {
    const m = await mount('The boy ran ');
    m.cursor(5, 8);
    m.box();
    fireEvent.change(field(), { target: { value: 'Rui' } });
    expect(options()).toEqual(FOUR);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(m.editor.view.hasFocus()).toBe(true);
    await m.made(RUI);
    expect(m.text()).toBe(`The [boy](pulp:${RUI}) ran&#32;`);
    m.cursor(m.editor.state.doc.content.size - 1);
    m.box();
    fireEvent.change(field(), { target: { value: 'Rui' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    m.type('on');
    await m.made(RUI);
    expect(m.text()).toBe(`The [boy](pulp:${RUI}) ran [Rui](pulp:${RUI})on`);
  });
});

describe('Change', () => {
  it('opens the box on the link, keeps its words and replaces only the address', async () => {
    const m = await mount(`See [the **old** one](pulp:${INES}) now`);
    const user = userEvent.setup();
    m.cursor(7);
    act(() => m.handle().link());
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change' }));
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Link' })).toBeNull();
    expect(document.activeElement).toBe(field());
    await user.keyboard('ana{Enter}');
    expect(m.text()).toBe(`See [the **old** one](pulp:${ANA}) now`);
  });

  it('is offered on broken and web links too', async () => {
    const m = await mount(`[gone](pulp:${RUI}) [web](https://a.example)`);
    for (const at of [2, 7]) {
      m.cursor(at);
      act(() => m.handle().link());
      expect(screen.getByRole('button', { name: 'Change' }).querySelector('svg')).toBeTruthy();
      m.key('Escape');
    }
  });
});

describe('for screen readers', () => {
  it('the place for its messages is there, empty, before the list opens', async () => {
    const m = await mount('');
    const place = m.container.querySelector('[aria-live="polite"][aria-atomic="true"]')!;
    expect(place.textContent).toBe('');
    m.type('[[an');
    expect(place.textContent).toBe('3 results');
    expect(m.container.contains(place)).toBe(true);
    m.key('Escape');
    expect(place.textContent).toBe('');
  });

  it('announces its count, and the editor names the chosen row while the list is open', async () => {
    const m = await mount('');
    const dom = m.editor.view.dom;
    m.type('[[an');
    expect(said()).toBe('3 results');
    expect(document.getElementById(dom.getAttribute('aria-activedescendant')!)!.textContent).toContain('Ana Ferreira');
    expect(dom.getAttribute('aria-controls')).toBe(list()!.id);
    m.key('ArrowDown');
    expect(document.getElementById(dom.getAttribute('aria-activedescendant')!)!.textContent).toContain('Ana alone');
    m.type('a f');
    expect(said()).toBe('1 result');
    m.key('Escape');
    expect(said()).toBe('');
    expect(dom.hasAttribute('aria-activedescendant')).toBe(false);
    expect(dom.hasAttribute('aria-controls')).toBe(false);
  });

  it('the box names the chosen row itself', async () => {
    const m = await mount('', { recent: [ANA] });
    m.box();
    expect(document.getElementById(field().getAttribute('aria-activedescendant')!)!.textContent).toContain('Ana Ferreira');
    expect(field().getAttribute('aria-controls')).toBe(list()!.id);
    expect(m.editor.view.dom.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('says that there is no such item', async () => {
    const m = await mount('');
    m.type('[[Rui');
    expect(said()).toBe('No item called “Rui”. Make one and link to it:');
  });
});

describe('listHeight', () => {
  it('is the larger room above or below the words, less the rest of the list, and never under two rows', () => {
    const seen = { top: 50, bottom: 800 };
    expect(listHeight({ top: 600, bottom: 630 }, seen, 100)).toBe(442);
    expect(listHeight({ top: 100, bottom: 130 }, seen, 100)).toBe(562);
    expect(listHeight({ top: 100, bottom: 130 }, { top: 50, bottom: 200 }, 100)).toBe(88);
  });
});

describe('rank', () => {
  const items = new Map(['Banana', 'Joana', 'Ana', 'Mariana', 'Ana B'].map((title, i) => [String(i), { id: String(i), title, folder: '' }]));
  const titles = (query: string, recent: string[] = []) => rank(items, new Map(), recent, query).map((c) => c.title);

  it('best first, equal ones in the tree\'s order', () => {
    expect(titles('ana')).toEqual(['Ana', 'Ana B', 'Banana', 'Joana', 'Mariana']);
  });

  it('an empty query gives the items opened last, skipping those that are gone', () => {
    expect(titles('', ['3', 'gone', '0'])).toEqual(['Mariana', 'Banana']);
  });

  it('gives at most 8', () => {
    const many = new Map(Array.from({ length: 12 }, (_, i) => [String(i), { id: String(i), title: `A${i}`, folder: '' }]));
    expect(rank(many, new Map(), [], 'a')).toHaveLength(8);
    expect(rank(many, new Map(), [...many.keys()], '')).toHaveLength(8);
  });
});
