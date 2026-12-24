// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import UndoNotice from './UndoNotice';
import { t } from '../i18n/en';
import { expectDesignRules } from '../test/designRules';

afterEach(() => { vi.useRealTimers(); cleanup(); document.body.innerHTML = ''; });

const show = () => {
  const onUndo = vi.fn();
  const onClose = vi.fn();
  const view = render(<UndoNotice message={t('profile.fieldRemoved')} onUndo={onUndo} onClose={onClose} />);
  return { onUndo, onClose, ...view };
};
const ctrlZ = (el: Element, over: object = {}) => fireEvent.keyDown(el, { key: 'z', ctrlKey: true, ...over });
const add = (html: string) => { const d = document.createElement('div'); d.innerHTML = html; document.body.append(d); return d.firstElementChild!; };

it('is a status with an Undo button; Undo restores and closes', () => {
  const { onUndo, onClose, container } = show();
  expect(screen.getByRole('status').textContent).toContain('Field removed');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(onUndo).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  expectDesignRules(container);
});

it('closes after 8 s, even if the parent re-renders meanwhile', () => {
  vi.useFakeTimers();
  const onClose = vi.fn();
  const { rerender } = render(<UndoNotice message="m" onUndo={() => {}} onClose={() => onClose()} />);
  act(() => { vi.advanceTimersByTime(5000); });
  rerender(<UndoNotice message="m" onUndo={() => {}} onClose={() => onClose()} />);
  act(() => { vi.advanceTimersByTime(2999); });
  expect(onClose).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(1); });
  expect(onClose).toHaveBeenCalledOnce();
});

it('Ctrl+Z (or Cmd+Z) restores while it shows, but not in the body or in an input with its own typing', () => {
  const { onUndo, onClose, unmount } = show();
  const body = add('<div contenteditable="true"><p>x</p></div>');
  ctrlZ(body.firstElementChild!);
  const typed = add('<input />');
  fireEvent.input(typed, { target: { value: 'a' } });
  ctrlZ(typed);
  ctrlZ(document.body, { shiftKey: true }); // redo
  expect(onUndo).not.toHaveBeenCalled();
  expect(ctrlZ(add('<input />'))).toBe(false); // untouched input: ours, default prevented
  expect(onUndo).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  unmount();
  ctrlZ(document.body, { ctrlKey: false, metaKey: true });
  expect(onUndo).toHaveBeenCalledOnce();
});
