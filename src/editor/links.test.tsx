// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeDoc, serializeBody } from '../markdown';
import { expectDesignRules } from '../test/designRules';
import { noLinks } from '../test/noLinks';
import Editor, { type EditorHandle } from './Editor';
import { linkAt, type LinkChoice } from './links';

const TOMAS = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const GONE = '01BX5ZZKBKACTAV9WEVGEMMVRZ';
const WEB = 'https://tides.example/1987?a=1&copy=2';
const WHY = 'Its item was deleted or is in the trash. If you restore it, the link works again.';
const tomas: LinkChoice = { id: TOMAS, title: 'Tomás Reis', folder: 'Characters', itemType: 'profile', profileKind: 'character' };

afterEach(() => { cleanup(); clearMocks(); });

async function mount(body: string) {
  const saves: string[] = [];
  mockIPC((cmd) => { saves.push(cmd); return null; });
  const items = new Map([[TOMAS, tomas]]);
  const links = { ...noLinks, find: (id: string) => items.get(id) ?? null, show: vi.fn(), openWeb: vi.fn() };
  const handle = createRef<EditorHandle>();
  const edited = vi.fn();
  let editor!: TiptapEditor;
  const { container } = render(
    <Editor ref={handle} project="p1" id="d1" doc={{ title: 'T', body }} links={links} onState={() => {}} onEdited={edited}
      onWords={() => {}} onRename={async () => {}} onReady={(e) => { editor = e; }} />,
  );
  await waitFor(() => expect(editor).toBeDefined());
  const anchor = () => editor.view.dom.querySelector('a')!;
  return {
    editor, container, links, items, edited, saves, anchor,
    handle: () => handle.current!,
    text: () => serializeBody(normalizeDoc(editor.getJSON() as never)),
    cursor: (from: number, to = from) => act(() => { editor.view.focus(); editor.commands.setTextSelection({ from, to }); }),
    // jsdom has no layout, so the test says which position is under the pointer.
    click: (pos: number, init: MouseEventInit = {}, el: Element = anchor()) => {
      editor.view.posAtCoords = () => ({ pos, inside: 0, affinity: 0 });
      fireEvent.mouseDown(el, init);
      fireEvent.mouseUp(el, init);
      return fireEvent.click(el, init); // false when the browser's own action was prevented
    },
    key: (key: string, init: KeyboardEventInit = {}) =>
      fireEvent.keyDown(editor.view.dom, { key, code: key, keyCode: { Enter: 13, Escape: 27 }[key], ...init }),
    drop: (pos: number, data: Record<string, string>) => {
      editor.view.posAtCoords = () => ({ pos, inside: 0, affinity: 0 });
      return fireEvent.drop(editor.view.dom, { dataTransfer: { types: Object.keys(data), files: [], getData: (type: string) => data[type] ?? '' } });
    },
  };
}
const card = () => screen.queryByRole('dialog', { name: 'Link' });
const buttons = () => within(card()!).getAllByRole('button').map((b) => b.textContent);
const item = `[Tomás](pulp:${TOMAS})`;

describe('linkAt', () => {
  it('finds a link from its start up to, not at, its end, and around a selection inside it', async () => {
    const { editor, cursor } = await mount(`a [b**c**d](${WEB}) e`);
    const at = (from: number, to = from) => { cursor(from, to); return linkAt(editor.state); };
    const link = { from: 3, to: 6, href: WEB };
    expect([at(2), at(3), at(5), at(6)]).toEqual([null, link, link, null]);
    expect([at(3, 6), at(4, 5), at(2, 4), at(5, 7)]).toEqual([link, link, null, null]);
  });
});

describe('the link card', () => {
  it('a plain click places the cursor and shows the card', async () => {
    const m = await mount(`${item} was here`);
    m.click(3);
    expect(m.editor.state.selection.from).toBe(3);
    expect(within(card()!).getByText('Tomás Reis')).toBeTruthy();
    expect(within(card()!).getByText('Character · in Characters')).toBeTruthy();
    expect(buttons()).toEqual(['Show beside', 'Change', 'Unlink']);
    expectDesignRules(m.container);
    act(() => m.editor.view.dispatch(m.editor.state.tr.insertText('x')));
    expect(card()).toBeNull();
    expect(m.links.show).not.toHaveBeenCalled();
  });

  it('a click on the right half of the last letter still shows it', async () => {
    const m = await mount(`${item} was here`);
    m.click(6);
    expect(card()).toBeTruthy();
  });

  it('opens below the link, and above it only when there is no room below', async () => {
    const m = await mount(item);
    const sheet = m.container.querySelector<HTMLElement>('.sheet')!;
    const rect = (top: number, bottom: number) => () => ({ top, bottom, left: 0, right: 600, width: 600, height: bottom - top }) as DOMRect;
    sheet.getBoundingClientRect = rect(0, 900);
    m.editor.view.coordsAtPos = () => ({ top: 300, bottom: 328, left: 50, right: 50 });
    sheet.parentElement!.getBoundingClientRect = rect(0, 700);
    m.click(3);
    expect(card()!.style.top).toBe('336px');
    sheet.parentElement!.getBoundingClientRect = rect(0, 330);
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(card()!.style.top).toBe('292px');
  });

  it.each([['web', WEB, 'Web page'], ['broken', `pulp:${GONE}`, 'This link leads nowhere']])('a click on the icon after a %s link opens the same card', async (_kind, href, words) => {
    const m = await mount(`See [a **b**](${href}) now`);
    const icon = m.editor.view.dom.querySelector('.link-icon path')!;
    m.click(8, {}, icon);
    expect(within(card()!).getByText(words)).toBeTruthy();
    m.key('Escape');
    m.click(8, { ctrlKey: true }, icon);
    expect(m.links.openWeb.mock.calls).toEqual(href === WEB ? [[WEB]] : []);
    expect(m.editor.state.selection.empty).toBe(true);
  });

  it('goes away when the cursor leaves the link or words are selected', async () => {
    const m = await mount(`${item} was here`);
    m.click(3);
    m.cursor(9);
    expect(card()).toBeNull();
    m.click(3);
    m.cursor(2, 4);
    expect(card()).toBeNull();
  });

  it('goes away when focus or the mouse goes elsewhere', async () => {
    const m = await mount(item);
    m.click(3);
    fireEvent.mouseDown(document.body);
    expect(card()).toBeNull();
    m.click(3);
    act(() => screen.getByRole('textbox', { name: 'Title' }).focus());
    expect(card()).toBeNull();
  });

  it('a web link shows its whole address and opens in the browser', async () => {
    const m = await mount(`[tides](${WEB})`);
    m.click(3);
    expect(within(card()!).getByText('Web page').querySelector('svg')!.getAttribute('fill')).toBe('var(--muted)');
    expect(within(card()!).getByText(WEB)).toBeTruthy();
    expect(buttons()).toEqual(['Open in browser', 'Change', 'Unlink']);
    expectDesignRules(m.container);
    fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));
    expect(m.links.openWeb).toHaveBeenCalledWith(WEB);
    expect(card()).toBeNull();
  });

  it('a chapter says Document; an item in no folder names none', async () => {
    const m = await mount(item);
    m.items.set(TOMAS, { id: TOMAS, title: 'One', folder: 'Manuscript' });
    m.click(3);
    expect(within(card()!).getByText('Document · in Manuscript')).toBeTruthy();
    m.items.set(TOMAS, { id: TOMAS, title: 'One', folder: '' });
    act(() => m.handle().linksChanged());
    expect(within(card()!).getByText('Document')).toBeTruthy();
  });

  it('Ctrl+K in a link opens the card with the first button focused', async () => {
    const m = await mount(`${item} was here`);
    const user = userEvent.setup();
    m.cursor(9);
    act(() => m.handle().link());
    expect(card()).toBeNull();
    m.cursor(3);
    act(() => m.handle().link());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show beside' }));
    const about = document.getElementById(card()!.getAttribute('aria-describedby')!)!;
    expect(about.textContent).toBe('Tomás ReisCharacter · in Characters');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Unlink' }));
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Escape' })).toBe(false);
    expect(card()).toBeNull();
    expect(m.editor.view.hasFocus()).toBe(true);
    expect(m.editor.state.selection.from).toBe(3);
  });

  it('Escape in the text closes a card opened by a click; Ctrl+K moves into it', async () => {
    const m = await mount(item);
    m.click(3);
    expect(m.editor.view.hasFocus()).toBe(true);
    act(() => m.handle().link());
    expect(card()!.contains(document.activeElement)).toBe(true);
    m.click(3);
    expect(m.key('Escape')).toBe(false);
    expect(card()).toBeNull();
  });

  it('Unlink keeps the words', async () => {
    const m = await mount(`See [a **b** c](${WEB}) now`);
    act(() => m.editor.view.dispatch(m.editor.state.tr.insertText('!', 1)));
    const before = m.text();
    m.click(7);
    fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    expect(m.text()).toBe('!See a **b** c now\n');
    expect(card()).toBeNull();
    expect(m.editor.view.hasFocus()).toBe(true);
    act(() => { m.editor.commands.undo(); });
    expect(m.text()).toBe(before);
  });

  it('a locked editor shows no card', async () => {
    const m = await mount(item);
    m.click(3);
    act(() => m.handle().lock(true));
    expect(card()).toBeNull();
    expect(m.click(3)).toBe(false);
    act(() => m.handle().link());
    m.click(3, { ctrlKey: true });
    expect(card()).toBeNull();
    expect(m.links.show).not.toHaveBeenCalled();
  });
});

describe('the link card and the rest of the screen', () => {
  it('does not come back when a lock ends', async () => {
    const m = await mount(item);
    m.cursor(3);
    act(() => m.handle().link());
    act(() => m.handle().lock(true));
    act(() => m.handle().lock(false));
    expect(card()).toBeNull();
  });

  it('Ctrl+K does nothing while the focus is outside the text', async () => {
    const m = await mount(item);
    m.cursor(3);
    const title = screen.getByRole('textbox', { name: 'Title' });
    act(() => title.focus());
    act(() => m.handle().link());
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(title);
  });
});

describe('following', () => {
  it('Ctrl+click and Ctrl+Enter follow', async () => {
    const m = await mount(`${item} and [tides](${WEB})`);
    m.click(3, { ctrlKey: true });
    expect(m.links.show.mock.calls).toEqual([[TOMAS]]);
    m.cursor(3);
    m.key('Enter', { ctrlKey: true });
    expect(m.links.show).toHaveBeenCalledTimes(2);
    m.click(13, { ctrlKey: true }, m.editor.view.dom.querySelectorAll('a')[1]);
    m.cursor(13);
    m.key('Enter', { ctrlKey: true });
    expect(m.links.openWeb.mock.calls).toEqual([[WEB], [WEB]]);
    expect(card()).toBeNull();
  });

  it('Ctrl+click never selects the paragraph, which the next key would replace', async () => {
    const m = await mount(`[tides](${WEB})`);
    m.click(3, { ctrlKey: true });
    expect(m.editor.state.selection.empty).toBe(true);
  });

  it('Ctrl+Enter in a checklist', async () => {
    const m = await mount(`- [ ] ${item} rows`);
    const boxes = () => m.text().slice(0, 5);
    const start = m.editor.view.posAtDOM(m.anchor(), 0);
    m.cursor(start + 1);
    m.key('Enter', { ctrlKey: true });
    expect(m.links.show).toHaveBeenCalledWith(TOMAS);
    expect(boxes()).toBe('- [ ]');
    m.cursor(start + 8);
    m.key('Enter', { ctrlKey: true });
    expect(boxes()).toBe('- [x]');
  });

  it('the webview never follows a link itself', async () => {
    const m = await mount(`${item} [web](${WEB}) [gone](pulp:${GONE})`);
    for (const a of m.editor.view.dom.querySelectorAll('a')) {
      for (const ctrlKey of [false, true]) {
        expect(fireEvent.click(a, { ctrlKey })).toBe(false);
        expect(fireEvent(a, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1, ctrlKey }))).toBe(false);
      }
    }
  });
});

describe('broken and web links in the text', () => {
  it('a broken link says so', async () => {
    const m = await mount(`Only [Dona **Rosa**](pulp:${GONE}) had it`);
    const broken = () => m.editor.view.dom.querySelectorAll<HTMLElement>('.link-broken');
    const icons = () => m.editor.view.dom.querySelectorAll('.link-icon');
    expect([...broken()].map((el) => el.textContent).join('')).toBe('Dona Rosa');
    expect(broken()[0].title).toBe(WHY);
    expect(icons()).toHaveLength(1);
    expect(icons()[0].getAttribute('aria-hidden')).toBe('true');
    expect((icons()[0] as HTMLElement).contentEditable).toBe('false');
    m.cursor(7);
    m.key('Enter', { ctrlKey: true });
    expect(m.links.show).not.toHaveBeenCalled();
    expect(within(card()!).getByText('This link leads nowhere')).toBeTruthy();
    expect(within(card()!).getByText(WHY)).toBeTruthy();
    expect(buttons()).toEqual(['Change', 'Unlink']);
    expectDesignRules(m.container);

    const before = m.text();
    m.items.set(GONE, { ...tomas, id: GONE });
    act(() => m.handle().linksChanged());
    expect(broken()).toHaveLength(0);
    expect(icons()).toHaveLength(0);
    expect(buttons()).toEqual(['Show beside', 'Change', 'Unlink']);
    expect(m.text()).toBe(before);
    expect(m.edited).not.toHaveBeenCalled();
    expect(m.handle().dirty()).toBe(false);
    await act(async () => { await m.handle().flush(); });
    expect(m.saves).not.toContain('save_document');
  });

  it('a partly bold web link has one icon; a link to an item has none', async () => {
    const m = await mount(`${item} [a **b** c](${WEB})`);
    expect(m.editor.view.dom.querySelectorAll('.link-icon')).toHaveLength(1);
  });
});

describe('a web address dropped on the text becomes a link', () => {
  it('with only the address, the address is the text, at the drop point', async () => {
    const m = await mount('See  now');
    expect(m.drop(5, { 'text/uri-list': `# a comment\r\n${WEB}\r\n` })).toBe(false);
    expect(m.editor.state.doc.textContent).toBe(`See ${WEB} now`);
    expect(m.anchor().getAttribute('href')).toBe(WEB);
    expect(m.anchor().textContent).toBe(WEB);
    expect(m.text()).toContain(`](${WEB}) now`);
  });

  it('with the page\'s own words, those are linked', async () => {
    const m = await mount('See  now');
    m.drop(5, { 'text/uri-list': WEB, 'text/plain': WEB, 'text/html': `<a href="${WEB.replace('&', '&amp;')}">tides</a>` });
    expect(m.text()).toBe(`See [tides](${WEB}) now\n`);
  });

  it.each(['file:///C:/a.txt', 'javascript:alert(1)', `pulp:${TOMAS}`])('%s inserts nothing', async (address) => {
    const m = await mount('See');
    expect(m.drop(4, { 'text/uri-list': address, 'text/plain': address })).toBe(false);
    expect(m.text()).toBe('See\n');
  });

  it('a drag from inside the editor still moves text', async () => {
    const m = await mount('one two');
    m.cursor(1, 5);
    const slice = m.editor.state.selection.content();
    m.editor.view.dragging = { slice, move: true };
    m.drop(8, { 'text/uri-list': WEB, 'text/plain': 'one ' });
    expect(m.editor.state.doc.textContent).toBe('twoone ');
  });
});

it('on a phone, where nothing fits beside the text, the card says Show', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 480px)' }));
  try {
    const m = await mount(`${item} was here`);
    m.click(3);
    expect(buttons()).toEqual(['Show', 'Change', 'Unlink']);
  } finally { vi.unstubAllGlobals(); }
});
