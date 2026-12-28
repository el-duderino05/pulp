// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { createRef, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import ProfileFacts, { type FactsHandle } from './ProfileFacts';
import { t } from '../i18n/en';
import type { ProfileFacts as Facts } from '../app/core';
import { expectDesignRules } from '../test/designRules';

afterEach(() => { vi.useRealTimers(); cleanup(); clearMocks(); });

const facts = (over: Partial<Facts> = {}): Facts => ({
  names: null, editable: true,
  fields: [{ label: 'Age', value: '' }, { label: 'Occupation', value: 'Keeper' }, { label: 'Pronunciation', value: 'AH-na' }],
  ...over,
});

function setup(over: Partial<ComponentProps<typeof ProfileFacts>> = {}, save: () => unknown = () => null) {
  const calls: { cmd: string; args: any }[] = [];
  mockIPC((cmd, args) => { calls.push({ cmd, args }); return save(); });
  const ref = createRef<FactsHandle>();
  const props = {
    project: 'p1', id: 'c1', kind: 'character', facts: facts(), onNames: vi.fn(), onRemoved: vi.fn(),
    onState: vi.fn(), onEdited: vi.fn(), ...over,
  };
  const view = render(<ProfileFacts ref={ref} {...props} />);
  const flush = () => act(async () => { await ref.current!.flush(); });
  const saves = () => calls.filter((c) => c.cmd === 'save_profile_facts').map((c) => c.args);
  return { ...view, ...props, ref, flush, saves, user: userEvent.setup() };
}
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const labels = () => screen.getAllByRole('textbox', { name: t('profile.fieldLabel') }).map((e) => (e as HTMLInputElement).value);
const noNames = { first: null, surname: null, full: null, other: [] };

it('character shows names and details groups; place shows only details', () => {
  setup();
  expect(screen.getByRole('group', { name: 'Names' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Details' })).toBeTruthy();
  for (const n of ['First name', 'Surname', 'Full name', 'Other names']) expect(box(n)).toBeTruthy();
  expect(box('Occupation').value).toBe('Keeper');
  cleanup();
  setup({ kind: 'place' });
  expect(screen.queryByRole('group', { name: 'Names' })).toBeNull();
  expect(screen.getByRole('group', { name: 'Details' })).toBeTruthy();
});

it('typing a value autosaves after 2 s with the full fields list, as typed', async () => {
  vi.useFakeTimers();
  const { saves, onEdited, onState } = setup({ kind: 'place' });
  fireEvent.change(box('Age'), { target: { value: ' 34 ' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
  expect(saves()).toEqual([]);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(saves()).toEqual([{ project: 'p1', id: 'c1', names: null, fields: [
    { label: 'Age', value: ' 34 ' }, { label: 'Occupation', value: 'Keeper' }, { label: 'Pronunciation', value: 'AH-na' }] }]);
  expect(onEdited).toHaveBeenCalled();
  expect(vi.mocked(onState).mock.calls.slice(-1)[0]![0]).toBe('saved');
});

it('Add field focuses a new label; Enter moves to value; Escape on an empty row removes it without saving', async () => {
  const { user, flush, saves, onRemoved, onEdited } = setup();
  await user.click(screen.getByRole('button', { name: 'Add field' }));
  const label = document.activeElement as HTMLInputElement;
  expect(label.getAttribute('aria-label')).toBe('Field name');
  expect(label.value).toBe('');
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(box('Value'));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('textbox', { name: 'Value' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add field' }));
  await flush();
  expect(saves()).toEqual([]);
  expect(onEdited).not.toHaveBeenCalled();
  expect(onRemoved).not.toHaveBeenCalled();
});

it('a row with only a label or only a value is saved; a wholly blank one is not; duplicates stay apart', async () => {
  const { user, flush, saves } = setup({ kind: 'item', facts: facts({ fields: [{ label: 'Age', value: '1' }] }) });
  const addButton = screen.getByRole('button', { name: 'Add field' });
  await user.click(addButton);
  await user.keyboard('Age'); // label only, and a duplicate
  await user.click(addButton);
  await user.keyboard('{Enter}lost?'); // value only
  await user.click(addButton); // left blank
  await flush();
  expect(saves().slice(-1)[0]!.fields).toEqual([{ label: 'Age', value: '1' }, { label: 'Age', value: '' }, { label: '', value: 'lost?' }]);
});

it('Alt+ArrowDown moves Occupation below Pronunciation and saves the new order', async () => {
  const { user, flush, saves } = setup();
  await user.click(box('Occupation'));
  await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
  expect(labels()).toEqual(['Age', 'Pronunciation', 'Occupation']);
  expect(document.activeElement).toBe(box('Occupation'));
  await flush();
  expect(saves()[0].fields.map((f: any) => f.label)).toEqual(['Age', 'Pronunciation', 'Occupation']);
  await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{ArrowUp}{/Alt}');
  expect(labels()).toEqual(['Occupation', 'Age', 'Pronunciation']);
  expect(document.activeElement).toBe(box('Occupation'));
});

it('dragging a grip onto another row moves it there', async () => {
  const { flush, saves } = setup();
  const data = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(screen.getByRole('button', { name: 'Drag to reorder Age' }), { dataTransfer: data });
  expect(fireEvent.dragOver(box('Pronunciation'), { dataTransfer: data })).toBe(false); // accepts the drop
  fireEvent.drop(box('Pronunciation'), { dataTransfer: data });
  expect(labels()).toEqual(['Occupation', 'Pronunciation', 'Age']);
  await flush();
  expect(saves()).toHaveLength(1);
  // A private type only: a drop that misses the rows must not type the label into the body or a name.
  expect(data.setData.mock.calls.map((c) => c[0])).toEqual(['application/x-pulp-field']);
  expect(fireEvent.dragOver(box('Age'), { dataTransfer: data })).toBe(true); // any other drag is left alone
});

it('remove field calls onRemoved; its undo restores the row at the same place', async () => {
  const { user, flush, saves, onRemoved } = setup();
  await user.click(screen.getByRole('button', { name: 'Remove field Occupation' }));
  expect(labels()).toEqual(['Age', 'Pronunciation']);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove field Pronunciation' }));
  await flush();
  expect(saves()[0].fields.map((f: any) => f.label)).toEqual(['Age', 'Pronunciation']);
  act(() => vi.mocked(onRemoved).mock.calls[0][0]());
  expect(labels()).toEqual(['Age', 'Occupation', 'Pronunciation']);
  expect(box('Occupation').value).toBe('Keeper');
  await flush();
  expect(saves().slice(-1)[0]!.fields.map((f: any) => f.label)).toEqual(['Age', 'Occupation', 'Pronunciation']);
});

it('other names: Enter adds, the x removes, Backspace on the empty input removes the last', async () => {
  const { user, flush, saves, onNames } = setup({ facts: facts({ names: { ...noNames, other: ['Aninhas'] } }) });
  await user.type(box('Other names'), 'Nita{Enter}Ana B{Enter}');
  await user.click(screen.getByRole('button', { name: 'Remove Aninhas' }));
  await user.type(box('Other names'), '{Backspace}');
  await flush();
  expect(saves()[0].names).toEqual({ ...noNames, other: ['Nita'] });
  expect(onNames).toHaveBeenCalledTimes(1);
});

it('a name typed into the add box but not entered is kept on blur and on commitDraft', async () => {
  const { user, ref, flush, saves } = setup();
  await user.type(box('Other names'), 'Nita');
  await user.tab();
  await user.type(box('Other names'), 'Bea');
  act(() => ref.current!.commitDraft());
  await flush();
  expect(saves().slice(-1)[0]!.names.other).toEqual(['Nita', 'Bea']);
  expect(box('Other names').value).toBe('');
});

it('onNames gets the names before and after each save; clearing them does not stop the title following', async () => {
  const { user, flush, onNames } = setup();
  await user.type(box('First name'), 'Ana');
  await flush();
  await user.clear(box('First name'));
  await flush();
  await user.type(box('First name'), 'Bea');
  await flush();
  expect(vi.mocked(onNames).mock.calls.map(([a, b]) => [a?.first ?? null, b?.first])).toEqual([[null, 'Ana'], ['Ana', ''], ['Ana', 'Bea']]);
});

it('a failed save keeps what was typed and reports it; flush says no', async () => {
  const { user, ref, onState, onNames } = setup({}, () => Promise.reject({ code: 'io', detail: 'locked' }));
  await user.type(box('First name'), 'Ana');
  let ok = true;
  await act(async () => { ok = await ref.current!.flush(); });
  expect(ok).toBe(false);
  expect(ref.current!.dirty()).toBe(true);
  expect(box('First name').value).toBe('Ana');
  expect(vi.mocked(onState).mock.calls.slice(-1)[0]![0]).toBe('failed');
  expect(onNames).not.toHaveBeenCalled();
});

it('newer typing is never replaced by a fresh copy of the facts', async () => {
  const { user, rerender, ref, ...props } = setup();
  await user.type(box('Age'), '34');
  rerender(<ProfileFacts ref={ref} {...props} facts={facts()} />);
  expect(box('Age').value).toBe('34');
  expect(document.activeElement).toBe(box('Age'));
});

it('a later copy that says read-only, or editable, changes nothing until a remount', async () => {
  const { user, rerender, ref, flush, saves, ...props } = setup();
  await user.type(box('Age'), '34');
  rerender(<ProfileFacts ref={ref} {...props} facts={facts({ editable: false })} />);
  await flush();
  expect(saves()).toHaveLength(1); // the pending edit is not thrown away
  cleanup();
  const locked = setup({ facts: facts({ editable: false }) });
  locked.rerender(<ProfileFacts {...locked} facts={facts({ fields: [] })} />);
  expect(screen.queryByRole('textbox')).toBeNull(); // never editable over the old, partial rows
  expect(screen.getByText('Keeper')).toBeTruthy();
});

it('a new character starts in First name', () => {
  setup({ focusFirstName: true });
  expect(document.activeElement).toBe(box('First name'));
});

it('locked: nothing can be changed', async () => {
  const { user, flush, saves, onRemoved } = setup({ locked: true });
  await user.type(box('Age'), '9');
  await user.click(screen.getByRole('button', { name: 'Remove field Age' }));
  fireEvent.keyDown(box('Age'), { key: 'ArrowDown', altKey: true });
  expect(labels()).toEqual(['Age', 'Occupation', 'Pronunciation']);
  expect(box('Age').readOnly).toBe(true);
  expect(onRemoved).not.toHaveBeenCalled();
  await flush();
  expect(saves()).toEqual([]);
});

it('read-only facts show the note and never call save_profile_facts', async () => {
  const names = { ...noNames, first: 'Ana', other: ['Aninhas'] };
  const { flush, saves, container } = setup({ facts: facts({ names, editable: false }) });
  expect(screen.getByText(t('profile.factsReadOnly'))).toBeTruthy();
  for (const v of ['Ana', 'Aninhas', 'Occupation', 'Keeper']) expect(screen.getByText(v)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  await flush();
  expect(saves()).toEqual([]);
  expectDesignRules(container);
});

it.each([['\\n', '\n'], ['\\r\\n', '\r\n'], ['a lone \\r', '\r'], ['two breaks', '\n\n']])('read-only facts show words split by %s apart', (_name, br) => {
  const two = (a: string, b: string) => a + br + b;
  const { container } = setup({ facts: { editable: false,
    names: { first: two('Ana', 'Rita'), surname: two('Reis', 'Lima'), full: two('Ana', 'Lima'), other: [two('Ni', 'Na')] },
    fields: [{ label: two('Eye', 'colour'), value: two('Grey', 'green') + br }] } });
  const texts = (selector: string) => [...container.querySelectorAll(selector)].map((e) => e.textContent!.trim());
  expect(texts('dd')).toEqual(['Ana Rita', 'Reis Lima', 'Ana Lima', 'Ni Na', 'Grey green']);
  expect(texts('dt').slice(-1)).toEqual(['Eye colour']);
});

it('follows the design rules', () => {
  expectDesignRules(setup({ facts: facts({ names: { ...noNames, other: ['Aninhas'] } }) }).container);
});

it('the key that ends an accent adds no name, moves nowhere and removes no field', () => {
  setup({ facts: facts({ fields: [{ label: '', value: '' }] }) });
  fireEvent.change(box('Other names'), { target: { value: 'José' } });
  fireEvent.keyDown(box('Other names'), { key: 'Enter', keyCode: 229 });
  expect(box('Other names').value).toBe('José');
  const label = box(t('profile.fieldLabel'));
  label.focus();
  fireEvent.keyDown(label, { key: 'Enter', keyCode: 229 });
  expect(document.activeElement).toBe(label);
  fireEvent.keyDown(label, { key: 'Escape', keyCode: 229 });
  expect(screen.queryAllByRole('textbox', { name: t('profile.fieldLabel') }).length).toBeGreaterThan(0);
});
