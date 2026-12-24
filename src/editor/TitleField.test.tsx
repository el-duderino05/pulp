// SPDX-License-Identifier: MPL-2.0
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import TitleField from './TitleField';

afterEach(cleanup);
const field = () => screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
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
