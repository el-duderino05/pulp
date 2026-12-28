// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import TitleField from './TitleField';

afterEach(cleanup);
const field = () => screen.getByRole('textbox', { name: 'Title' }) as HTMLTextAreaElement;
const ok = () => vi.fn(async (_: string) => {});

it('focusOnMount focuses the title with all text selected', () => {
  render(<TitleField title="Untitled note" onCommit={ok()} focusOnMount />);
  expect(document.activeElement).toBe(field());
  expect([field().selectionStart, field().selectionEnd]).toEqual([0, 13]);
});

it('Enter commits once, even with the blur that follows, and hands on to the body', async () => {
  const onCommit = ok();
  const onEnter = vi.fn(() => field().blur());
  const user = userEvent.setup();
  render(<TitleField title="Old" onCommit={onCommit} onEnter={onEnter} />);
  await user.clear(field());
  await user.type(field(), 'New{Enter}');
  expect(onCommit.mock.calls).toEqual([['New']]);
  expect(onEnter).toHaveBeenCalledOnce();
});

it('blur commits; Escape and a blank title restore the old one', async () => {
  const onCommit = ok();
  const user = userEvent.setup();
  render(<TitleField title="Old" onCommit={onCommit} />);
  await user.type(field(), 'er{Escape}');
  expect(field().value).toBe('Old');
  await user.clear(field());
  await user.type(field(), '   ');
  await user.tab();
  expect(field().value).toBe('Old');
  expect(onCommit).not.toHaveBeenCalled();
  await user.type(field(), 'er');
  await user.tab();
  expect(onCommit.mock.calls).toEqual([['Older']]);
});

it('a failed commit puts the old title back and can be tried again', async () => {
  const onCommit = vi.fn(async () => { throw new Error('no'); });
  const user = userEvent.setup();
  render(<TitleField title="Old" onCommit={onCommit} />);
  await user.type(field(), 'er{Enter}');
  await waitFor(() => expect(field().value).toBe('Old'));
  await user.type(field(), 'er{Enter}');
  expect(onCommit).toHaveBeenCalledTimes(2);
});

it('follows a new title from outside', () => {
  const { rerender } = render(<TitleField title="Old" onCommit={ok()} />);
  rerender(<TitleField title="Renamed in the tree" onCommit={ok()} />);
  expect(field().value).toBe('Renamed in the tree');
});

// Commits that stay pending until the test settles them.
function held() {
  const jobs: { ok: () => void; fail: () => void }[] = [];
  const onCommit = vi.fn((_: string) => new Promise<void>((ok, no) => jobs.push({ ok, fail: () => no(new Error('no')) })));
  return { jobs, onCommit };
}
const rename = async (user: ReturnType<typeof userEvent.setup>, to: string) => {
  await user.clear(field());
  await user.type(field(), `${to}{Enter}`);
};

it('two renames that both fail show the real title, and either can be sent again', async () => {
  const { jobs, onCommit } = held();
  const user = userEvent.setup();
  render(<TitleField title="Chapter 1" onCommit={onCommit} />);
  await rename(user, 'A');
  await rename(user, 'B');
  await act(async () => jobs[0].fail());
  await act(async () => jobs[1].fail());
  expect(field().value).toBe('Chapter 1');
  await rename(user, 'A');
  expect(onCommit.mock.calls).toEqual([['A'], ['B'], ['A']]);
});

it('typing on after Enter survives a failed rename', async () => {
  const { jobs, onCommit } = held();
  const user = userEvent.setup();
  render(<TitleField title="Old" onCommit={onCommit} />);
  await rename(user, 'New');
  await user.type(field(), 'er');
  await act(async () => jobs[0].fail());
  expect(field().value).toBe('Newer');
  await user.tab();
  expect(onCommit).toHaveBeenLastCalledWith('Newer');
});

it('the first of two renames landing does not pull the field back', async () => {
  const { jobs, onCommit } = held();
  const user = userEvent.setup();
  const { rerender } = render(<TitleField title="Old" onCommit={onCommit} />);
  await rename(user, 'A');
  await rename(user, 'B');
  rerender(<TitleField title="A" onCommit={onCommit} />);
  await act(async () => jobs[0].ok());
  expect(field().value).toBe('B');
  await act(async () => jobs[1].fail());
  expect(field().value).toBe('A'); // the last title that was confirmed
});

it('a long title is one value that can wrap, and pasted line breaks become spaces', async () => {
  const onCommit = ok();
  const user = userEvent.setup();
  render(<TitleField title="Old" onCommit={onCommit} />);
  expect(field().tagName).toBe('TEXTAREA');
  await user.clear(field());
  await user.paste('The long\r\n\nroad');
  expect(field().value).toBe('The long road');
  expect(field().parentElement!.dataset.value).toBe('The long road');
  await user.keyboard(' home{Enter}');
  expect(onCommit.mock.calls).toEqual([['The long road home']]);
});

it('the key that ends an accent neither commits nor discards the title', () => {
  const onCommit = ok();
  render(<TitleField title="Old" onCommit={onCommit} />);
  fireEvent.change(field(), { target: { value: 'Praça' } });
  for (const key of ['Enter', 'Escape']) fireEvent.keyDown(field(), { key, keyCode: 229 });
  expect(field().value).toBe('Praça');
  expect(onCommit).not.toHaveBeenCalled();
});
