// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SearchPane from './SearchPane';
import { t } from '../i18n/en';
import type { LinkChoice } from '../editor/links';
import { expectDesignRules } from '../test/designRules';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); cleanup(); clearMocks(); });

const ITEMS: Record<string, LinkChoice> = {
  d1: { id: 'd1', title: 'The night ferry', folder: 'Manuscript' },
  n1: { id: 'n1', title: 'Ferry timetable', folder: 'Notes', itemType: 'note' },
  p1: { id: 'p1', title: 'Ana', folder: 'Characters', itemType: 'profile', profileKind: 'character' },
};
const find = (id: string) => ITEMS[id] ?? null;

type Sent = { id: string; titleMarks: [number, number][]; hitCount: number; texts: string[] };
const answer = ({ id, titleMarks, hitCount, texts }: Sent) => ({
  id, titleMarks, hitCount, blocks: texts,
  hits: texts.map((text, block) => ({ kind: 'body', text, marks: [[0, 3]], place: { block, nth: 0, start: 0, end: 3 } })),
});
const d1 = answer({ id: 'd1', titleMarks: [[10, 15]], hitCount: 4, texts: ['One ferry.', 'Two <b>bold</b>.'] });
const n1 = answer({ id: 'n1', titleMarks: [], hitCount: 0, texts: [] }); // found by its title alone
const p1 = { id: 'p1', titleMarks: [], hitCount: 1, blocks: [], hits: [{ kind: 'detail', text: 'Ferry pilot', marks: [[0, 5]], place: null }] };

type Calls = { cmd: string; args: any }[];
function mock(search: (args: any) => unknown = () => [d1, n1, p1], item: (args: any) => unknown = () => null) {
  const calls: Calls = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    return cmd === 'search_project' ? search(args) : cmd === 'search_item' ? item(args) : null;
  });
  return calls;
}
function mount(over: Partial<Parameters<typeof SearchPane>[0]> = {}) {
  const props = { project: 'p1', find, current: null, beforeSearch: vi.fn(async () => {}), onOpen: vi.fn(() => true), onClose: vi.fn(), ...over };
  return { ...render(<SearchPane {...props} />), props };
}
const box = () => screen.getByRole('textbox', { name: t('search.label') }) as HTMLInputElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const wait = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async (key: string, target: Element = document.activeElement!) => { fireEvent.keyDown(target, { key }); await wait(); };
const search = async (value = 'ferry') => { type(value); await wait(200); };
const queries = (calls: Calls) => calls.filter((c) => c.cmd === 'search_project').map((c) => c.args.query);
const live = (container: HTMLElement) => container.querySelector('[aria-live]')!;
const button = (name: string | RegExp) => screen.getByRole('button', { name });

it('searches once, 200 ms after the last key and after the save', async () => {
  const order: string[] = [];
  const calls = mock(() => { order.push('search'); return []; });
  mount({ beforeSearch: vi.fn(async () => { order.push('save'); }) });
  expect(document.activeElement).toBe(box());
  for (const value of ['i', 'ines ', 'ines ferry']) { type(value); await wait(100); }
  expect(order).toEqual([]);
  await wait(100);
  expect(order).toEqual(['save', 'search']);
  expect(queries(calls)).toEqual(['ines ferry']);
  type('ines ferry '); // the same words: nothing new to ask
  await wait(200);
  expect(queries(calls)).toEqual(['ines ferry']);
});

it('Enter searches at once, and only once', async () => {
  const calls = mock(() => []);
  mount();
  type('ferry');
  await press('Enter', box());
  expect(queries(calls)).toEqual(['ferry']);
  await wait(500);
  expect(queries(calls)).toEqual(['ferry']);
});

it('blank and very long input cause no needless search', async () => {
  const calls = mock();
  const { props } = mount();
  await search('   ');
  await press('Enter', box());
  expect(props.beforeSearch).not.toHaveBeenCalled();
  expect(queries(calls)).toEqual([]);
  expect(box().maxLength).toBe(200);
  await search();
  type('');
  await wait();
  expect(screen.queryByText('One ferry.')).toBeNull(); // cleared at once
});

it('a slow earlier answer, or its error, never replaces a newer one', async () => {
  let fail: (e: unknown) => void = () => {};
  mock((args) => (args.query === 'old' ? new Promise((_, reject) => { fail = reject; }) : [p1]));
  mount();
  await search('old');
  await search('ferry');
  await act(async () => { fail('boom'); });
  await wait();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button(/^Ana/)).toBeTruthy();
});

it('words typed during a slow save are the ones searched', async () => {
  const saves: (() => void)[] = [];
  const calls = mock();
  mount({ beforeSearch: () => new Promise<void>((done) => saves.push(done)) });
  await search('one');
  await search('two');
  await act(async () => { saves.forEach((done) => done()); });
  await wait();
  expect(queries(calls)).toEqual(['two']);
});

it('shows the error of the current search', async () => {
  mock(() => Promise.reject('boom'));
  mount();
  await search();
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('lists marked titles, folders and two sentences as plain text, and counts the items', async () => {
  mock();
  const { container } = mount();
  const said = live(container);
  expect(said.textContent).toBe('');
  await search();
  expect(live(container)).toBe(said);
  expect(said.textContent).toBe(t('search.found', { n: 3 }));
  expect(button(/^The night ferry/).querySelector('mark')!.textContent).toBe('ferry');
  expect(button(/^The night ferry/).textContent).toContain('Manuscript');
  expect(button('Two <b>bold</b>.')).toBeTruthy();
  expect(container.querySelector('.hits b b')).toBeNull();
  expect(button(/^Ferry timetable/)).toBeTruthy(); // no sentences, still shown
  const more = button(t('search.moreIn', { n: 2, title: 'The night ferry' }));
  expect(more.getAttribute('aria-label')!.startsWith(more.textContent!)).toBe(true);
  expectDesignRules(container);
});

it('leaves out an item that is gone', async () => {
  mock(() => [p1, { ...n1, id: 'trashed' }]);
  const { container } = mount();
  await search();
  expect(live(container).textContent).toBe(t('search.foundOne'));
});

it('one-choice filters count what they show', async () => {
  mock();
  const { container } = mount();
  await search();
  expect(button(t('search.all')).getAttribute('aria-pressed')).toBe('true');
  for (const [name, shown] of [['search.documents', /^The night/], ['search.profiles', /^Ana/], ['search.notes', /^Ferry timetable/]] as const) {
    fireEvent.click(button(t(name)));
    expect(button(t(name)).getAttribute('aria-pressed')).toBe('true');
    expect(button(t('search.all')).getAttribute('aria-pressed')).toBe('false');
    expect(live(container).textContent).toBe(t('search.foundOne'));
    expect(button(shown)).toBeTruthy();
  }
});

it('says when nothing is found', async () => {
  mock(() => []);
  const { container } = mount();
  await search('lantern');
  expect(live(container).textContent).toContain(t('search.none', { query: 'lantern' }));
  expect(live(container).textContent).toContain(t('search.noneHow'));
});

it('“Show 2 more” loads the rest and moves the focus to the first of them', async () => {
  const rest = answer({ id: 'd1', titleMarks: [], hitCount: 4, texts: ['One ferry.', 'Two.', 'Three.', 'Four.'] });
  const calls = mock(undefined, () => rest);
  mount();
  await search();
  button(t('search.moreIn', { n: 2, title: 'The night ferry' })).focus();
  fireEvent.click(button(t('search.moreIn', { n: 2, title: 'The night ferry' })));
  await wait();
  expect(calls.find((c) => c.cmd === 'search_item')!.args).toEqual({ project: 'p1', query: 'ferry', id: 'd1' });
  expect(button('Four.')).toBeTruthy();
  expect(document.activeElement).toBe(button('Three.'));
  expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
});

it('keeps what is shown when the item no longer matches', async () => {
  mock(undefined, () => null);
  mount();
  await search();
  button(t('search.moreIn', { n: 2, title: 'The night ferry' })).focus();
  fireEvent.click(button(t('search.moreIn', { n: 2, title: 'The night ferry' })));
  await wait();
  expect(button('One ferry.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  expect(document.activeElement).toBe(button(/^The night ferry/));
});

it('opens a sentence at its place and a title without one', async () => {
  mock();
  const { props, rerender } = mount();
  await search();
  fireEvent.click(button('One ferry.'));
  expect(props.onOpen).toHaveBeenLastCalledWith('d1', { block: 'One ferry.', nth: 0, start: 0, end: 3 });
  fireEvent.click(button(/^The night ferry/));
  expect(props.onOpen).toHaveBeenLastCalledWith('d1');
  fireEvent.click(button('Ferry pilot'));
  expect(props.onOpen).toHaveBeenLastCalledWith('p1', null);
  rerender(<SearchPane {...props} current="d1" />);
  expect(button(/^The night ferry/).closest('li')!.className).toContain('on');
});

it('↓ enters the results and ↑ ↓ move through them', async () => {
  mock();
  mount();
  await search();
  await press('ArrowDown', box());
  expect(document.activeElement).toBe(button(/^The night ferry/));
  await press('ArrowDown');
  expect(document.activeElement).toBe(button('One ferry.'));
  await press('ArrowUp');
  await press('ArrowUp');
  expect(document.activeElement).toBe(box());
});

it('✕ and Escape close', async () => {
  mock();
  const { props } = mount();
  fireEvent.click(button(t('search.close')));
  await press('Escape', box());
  expect(props.onClose).toHaveBeenCalledTimes(2);
});

it('a filter that hides every match says so, not that nothing was found', async () => {
  mock(() => [d1]);
  const { container } = mount();
  await search();
  fireEvent.click(button(t('search.notes')));
  expect(live(container).textContent).toContain(t('search.noneOfKind', { kind: t('search.notes'), query: 'ferry' }));
  expect(live(container).textContent).toContain(t('search.otherKinds'));
  expect(live(container).textContent).not.toContain(t('search.none', { query: 'ferry' }));
});

it('does not mark a title that changed after the answer', async () => {
  mock();
  const { props, rerender } = mount();
  await search();
  rerender(<SearchPane {...props} find={(id) => (id === 'd1' ? { ...ITEMS.d1, title: 'Renamed chapter here' } : find(id))} />);
  expect(button(/^Renamed chapter here/).querySelector('mark')).toBeNull();
});

it('a “Show more” error goes when a retry works', async () => {
  let fails = 1;
  mock(undefined, () => { if (fails-- > 0) throw 'boom'; return d1; });
  mount();
  await search();
  const more = () => button(t('search.moreIn', { n: 2, title: 'The night ferry' }));
  fireEvent.click(more());
  await wait();
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(more());
  await wait();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a “Show more” error does not outlive its search', async () => {
  mock(undefined, () => { throw 'boom'; });
  mount();
  await search();
  fireEvent.click(button(t('search.moreIn', { n: 2, title: 'The night ferry' })));
  await wait();
  expect(screen.getByRole('alert')).toBeTruthy();
  await search('other');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('searching again closes what “Show more” had opened', async () => {
  mock(undefined, () => d1);
  mount();
  await search();
  fireEvent.click(button(t('search.moreIn', { n: 2, title: 'The night ferry' })));
  await wait();
  expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  await press('Enter', box());
  expect(button(t('search.moreIn', { n: 2, title: 'The night ferry' }))).toBeTruthy();
});
