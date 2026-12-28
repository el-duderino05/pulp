// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LinkChoice } from '../editor/links';
import { t } from '../i18n/en';
import { expectDesignRules } from '../test/designRules';
import SidePanel from './SidePanel';

const TOMAS = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const RUI = '01ARZ3NDEKTSV4RRFFQ69G5FB0';
const GONE = '01BX5ZZKBKACTAV9WEVGEMMVRZ';
const items = new Map<string, LinkChoice>([
  [TOMAS, { id: TOMAS, title: 'Tomás Reis', folder: 'Characters', itemType: 'profile', profileKind: 'character' }],
  [RUI, { id: RUI, title: 'Rui', folder: 'Notes', itemType: 'note' }],
  ['d1', { id: 'd1', title: 'The night ferry', folder: 'Manuscript' }],
]);
// As the core sends them: a hit's place names its block by number.
const ferry = {
  id: 'd1', titleMarks: [], hitCount: 2, blocks: ['Tomás left. Then Tomás came back.', 'Ask Tomás'],
  hits: [
    { kind: 'body', text: 'Then Tomás came back.', marks: [[5, 10]], place: { block: 0, nth: 0, start: 17, end: 22 } },
    { kind: 'heading', text: 'Ask Tomás', marks: [[4, 9]], place: { block: 1, nth: 2, start: 4, end: 9 } },
  ],
};
const note = { id: RUI, titleMarks: [], hitCount: 1, blocks: [], hits: [{ kind: 'detail', text: 'Tomás Reis', marks: [[0, 5]], place: null }] };

const body = `Knows [Rui](pulp:${RUI}) and [nobody](pulp:${GONE}). See [Tides](https://tides.example/a).\n\n## Past\n\nHe sailed.\n`;
const profile = {
  title: 'Tomás Reis', body, itemType: 'profile', profileKind: 'character',
  facts: { names: { first: 'Tomás', surname: 'Reis', full: null, other: ['Tozé'] }, fields: [{ label: 'Occupation', value: 'Pilot' }, { label: 'Age', value: '' }], editable: true },
};

afterEach(() => { cleanup(); clearMocks(); });

function setup(answers: Record<string, (args: any) => unknown>, over: Partial<Parameters<typeof SidePanel>[0]> = {}) {
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    calls.push(cmd);
    if (cmd in answers) return answers[cmd](args);
    throw { code: 'Internal', detail: cmd };
  });
  const props = {
    project: 'p1', itemId: TOMAS, itemType: undefined, preview: null, version: 0, find: (id: string) => items.get(id) ?? null,
    onOpen: vi.fn(), onPreview: vi.fn(), onBack: vi.fn(), onClose: vi.fn(), openWeb: vi.fn(), ...over,
  } as Parameters<typeof SidePanel>[0];
  const view = render(<SidePanel {...props} />);
  return { ...view, calls, props, again: (next: Partial<typeof props>) => view.rerender(<SidePanel {...props} {...next} />) };
}

describe('Links here', () => {
  it('lists the items with their type and sentences, the words of the link marked, and announces how many', async () => {
    const { container } = setup({ links_to: () => [ferry, note] });
    const heading = screen.getByRole('heading', { name: 'Links here' }); // there before the count is, so the count is announced
    expect(heading.getAttribute('aria-live')).toBe('polite');
    await waitFor(() => expect(heading.textContent).toBe('Links here · 2'));
    const [first, second] = within(screen.getByRole('list', { name: 'Links here' })).getAllByRole('listitem');
    expect(within(first).getByText('The night ferry')).toBeTruthy();
    expect(within(first).getByText('Document')).toBeTruthy();
    expect(within(second).getByText('Note')).toBeTruthy();
    expect(within(first).getAllByRole('button').map((b) => b.textContent)).toEqual(['Then Tomás came back.', 'Ask Tomás']);
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Tomás', 'Tomás', 'Tomás']);
    expect(screen.queryByRole('status')).toBeNull(); // the screen has one, for saving
    expectDesignRules(container);
  });

  it('is called Mentioned in on a profile, and leaves out an item that is not in the project tree', async () => {
    setup({ links_to: () => [ferry, note, { ...note, id: GONE }] }, { itemType: 'profile' });
    expect(await screen.findByRole('heading', { name: 'Mentioned in · 2' })).toBeTruthy();
  });

  it('says how to make a link when there is none', async () => {
    const { container } = setup({ links_to: () => [] });
    expect(await screen.findByText('No links here yet.')).toBeTruthy();
    expect(screen.getByText('Type [[ in any text to link to this page.')).toBeTruthy();
    expect(screen.getByRole('heading').textContent).toBe('Links here');
    expectDesignRules(container);
  });

  it('choosing a sentence opens the item at its place; one from its details has none', async () => {
    const { props } = setup({ links_to: () => [ferry, note] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ask Tomás' }));
    await user.click(screen.getByRole('button', { name: 'Tomás Reis' }));
    expect(vi.mocked(props.onOpen).mock.calls).toEqual([['d1', { block: 'Ask Tomás', nth: 2, start: 4, end: 9 }], [RUI, null]]);
    await user.click(screen.getByRole('button', { name: 'Close the side panel' }));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('reloads when the version rises, keeping what it shows; a slow older answer never replaces a newer one', async () => {
    const answers: ((v: unknown) => void)[] = [];
    const { again } = setup({ links_to: () => new Promise((done) => answers.push(done)) });
    await act(async () => answers[0]([ferry]));
    expect(screen.getByRole('heading').textContent).toBe('Links here · 1');
    again({ version: 1 });
    expect(screen.getByRole('heading').textContent).toBe('Links here · 1');
    again({ version: 2 });
    expect(answers).toHaveLength(3);
    await act(async () => answers[2]([ferry, note]));
    await act(async () => answers[1]([]));
    expect(screen.getByRole('heading').textContent).toBe('Links here · 2');
  });

  it('never shows another item’s links while its own are on their way', async () => {
    const { again } = setup({ links_to: ({ id }) => (id === TOMAS ? [ferry] : new Promise(() => {})) });
    await screen.findByText('The night ferry');
    again({ itemId: 'd1' });
    expect(screen.queryByText('The night ferry')).toBeNull();
    expect(screen.queryByText('No links here yet.')).toBeNull();
  });

  it('a failed load shows its message inside the panel', async () => {
    const { container } = setup({ links_to: () => { throw { code: 'Io', detail: '' }; } });
    expect((await screen.findByRole('alert')).textContent).toBeTruthy();
    expect(screen.queryByText('No links here yet.')).toBeNull();
    expectDesignRules(container);
  });
});

describe('the preview', () => {
  const open = (over = {}, doc: () => unknown = () => profile) => setup({ read_document: doc }, { itemId: 'd1', preview: TOMAS, ...over });

  it('shows the title, type, facts and text of an item, and nothing in it can be typed in', async () => {
    const { container, calls } = open({}, () => ({ ...profile, body: `${profile.body}\n- [ ] a task\n- [x] another\n` }));
    expect(await screen.findByRole('heading', { name: 'Tomás Reis' })).toBeTruthy();
    expect(screen.getByText('Character')).toBeTruthy();
    expect([...container.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['First name', 'Surname', 'Other names', 'Occupation']);
    expect(screen.getByText('Tozé')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Past' })).toBeTruthy();
    expect(screen.getByText('He sailed.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(container.querySelector('[contenteditable="true"], input:not(:disabled), textarea')).toBeNull();
    expect(screen.getAllByRole('checkbox').map((b) => [b.getAttribute('aria-label'), (b as HTMLInputElement).checked])).toEqual([['Not done: a task', false], ['Done: another', true]]);
    expect(container.querySelector('.link-broken')?.textContent).toBe('nobody');
    expect(screen.queryByText(t('profile.factsReadOnly'))).toBeNull();
    expect(new Set(calls)).toEqual(new Set(['read_document'])); // it only ever reads
    expectDesignRules(container);
  });

  it('a document says Document, and has no facts', async () => {
    const { container } = open({}, () => ({ title: 'Plain', body: 'Text' }));
    await screen.findByText('Text');
    expect(screen.getByText('Document')).toBeTruthy();
    expect(container.querySelector('dl')).toBeNull();
  });

  it('Open opens the item, and the arrow goes back', async () => {
    const { props } = open();
    const user = userEvent.setup();
    await screen.findByText('He sailed.');
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(vi.mocked(props.onOpen).mock.calls).toEqual([[TOMAS, null]]);
    await user.click(screen.getByRole('button', { name: 'Back to Links here' }));
    expect(props.onBack).toHaveBeenCalledOnce();
  });

  it('a link in it previews its item or opens the browser, and is never followed by the web view', async () => {
    const { container, props } = open();
    await screen.findByText('He sailed.');
    const [rui, nobody, tides] = container.querySelectorAll('a');
    for (const link of [rui, nobody, tides]) {
      for (const type of ['click', 'auxclick']) {
        const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: type === 'click' ? 0 : 1 });
        fireEvent(link, e);
        expect(e.defaultPrevented).toBe(true);
      }
    }
    expect(vi.mocked(props.onPreview).mock.calls).toEqual([[RUI]]);
    expect(vi.mocked(props.openWeb).mock.calls).toEqual([['https://tides.example/a']]);
  });

  it('Ctrl+click follows a link once', async () => {
    const { container, props } = open();
    await screen.findByText('He sailed.');
    const [rui, , tides] = container.querySelectorAll('a');
    fireEvent.click(rui, { ctrlKey: true });
    fireEvent.click(tides, { ctrlKey: true });
    expect(props.onPreview).toHaveBeenCalledTimes(1);
    expect(props.openWeb).toHaveBeenCalledTimes(1);
  });

  it('goes back to the list when its item disappears', async () => {
    const { props, again } = open();
    await screen.findByText('He sailed.');
    expect(props.onBack).not.toHaveBeenCalled();
    again({ find: () => null });
    expect(props.onBack).toHaveBeenCalled();
    expect(screen.queryByText('He sailed.')).toBeNull();
  });

  it('a link breaks, and is mended, with its item', async () => {
    const { container, again } = open();
    await screen.findByText('He sailed.');
    again({ find: (id) => (id === RUI ? null : items.get(id) ?? null) });
    expect([...container.querySelectorAll('.link-broken')].map((e) => e.textContent)).toEqual(['Rui', 'nobody']);
  });

  it('shows the text as it is now when the version rises', async () => {
    let text = 'Old words';
    const { again } = open({}, () => ({ title: 'Rui', body: text }));
    await screen.findByText('Old words');
    text = 'New words';
    again({ version: 1 });
    expect(await screen.findByText('New words')).toBeTruthy();
    expect(screen.queryByText('Old words')).toBeNull();
  });

  it('a failed load shows its message and still has the way back', async () => {
    const { container } = open({}, () => { throw { code: 'NotFound', detail: '' }; });
    expect((await screen.findByRole('alert')).textContent).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to Links here' })).toBeTruthy();
    expectDesignRules(container);
  });

  it('keeps the focus in the panel when what had it goes away', async () => {
    const { container, again } = setup({ read_document: () => profile, links_to: () => [] }, { itemId: 'd1', preview: TOMAS });
    const back = await screen.findByRole('button', { name: 'Back to Links here' });
    act(() => back.focus());
    again({ preview: null });
    await screen.findByText('No links here yet.');
    expect(container.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });
});
