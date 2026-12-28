// SPDX-License-Identifier: MPL-2.0
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { SnapshotRow } from '../app/core';
import { formatWhen } from '../app/format';
import { t } from '../i18n/en';
import { expectDesignRules } from '../test/designRules';
import { NameSnapshotDialog, SnapshotList } from './SnapshotDialogs';

afterEach(cleanup);

it('name dialog: Save is disabled while blank, Enter saves the trimmed name, Esc cancels', async () => {
  const onSave = vi.fn();
  const onCancel = vi.fn();
  const user = userEvent.setup();
  render(<NameSnapshotDialog onSave={onSave} onCancel={onCancel} />);
  const save = screen.getByRole('button', { name: t('snapshot.confirm') }) as HTMLButtonElement;
  const input = screen.getByRole('textbox', { name: t('snapshot.nameLabel') });
  expect(document.activeElement).toBe(input);
  expect(save.disabled).toBe(true);
  await user.keyboard('   {Enter}');
  expect(onSave).not.toHaveBeenCalled();
  await user.keyboard('  Before the rewrite {Enter}');
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledWith('Before the rewrite');
  await user.keyboard('{Escape}');
  expect(onCancel).toHaveBeenCalled();
});

it('snapshot list shows names and kinds in the given order, with Restore per row', async () => {
  const rows: SnapshotRow[] = [
    { id: 's4', takenAt: '2026-11-27T12:00:00Z', reason: 'named', name: 'Before the big rewrite' },
    { id: 's3', takenAt: '2026-11-27T11:00:00Z', reason: 'timer', name: null },
    { id: 's2', takenAt: '2026-11-27T10:00:00Z', reason: 'close', name: null },
    { id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'operation', name: null },
  ];
  const onRestore = vi.fn();
  const user = userEvent.setup();
  render(<SnapshotList rows={rows} onRestore={onRestore} onClose={vi.fn()} />);
  const items = screen.getAllByRole('listitem');
  expect(items).toHaveLength(4);
  const expected = ['Before the big rewrite', t('snapshot.timer'), t('snapshot.close'), t('snapshot.operation')];
  items.forEach((li, i) => {
    expect(li.textContent).toContain(`${formatWhen(rows[i].takenAt)} · ${expected[i]}`); // time and name never run together
  });
  await user.click(within(items[1]).getByRole('button', { name: t('snapshot.restore') }));
  expect(onRestore).toHaveBeenCalledWith('s3');
});

it('snapshot list says so when empty', () => {
  render(<SnapshotList rows={[]} onRestore={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByText(t('snapshot.empty'))).toBeTruthy();
});

it('Tab and Shift+Tab stay inside the dialog', async () => {
  const user = userEvent.setup();
  const rows: SnapshotRow[] = [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }];
  render(<SnapshotList rows={rows} onRestore={vi.fn()} onClose={vi.fn()} />);
  const restore = screen.getByRole('button', { name: t('snapshot.restore') });
  const close = screen.getByRole('button', { name: t('common.close') });
  expect(document.activeElement).toBe(restore);
  await user.tab();
  expect(document.activeElement).toBe(close);
  await user.tab();
  expect(document.activeElement).toBe(restore);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(close);
});

it('both dialogs follow the design rules', () => {
  const rows: SnapshotRow[] = [{ id: 's1', takenAt: '2026-11-27T09:00:00Z', reason: 'timer', name: null }];
  const a = render(<NameSnapshotDialog onSave={vi.fn()} onCancel={vi.fn()} />);
  expectDesignRules(a.container);
  cleanup();
  const b = render(<SnapshotList rows={rows} onRestore={vi.fn()} onClose={vi.fn()} />);
  expectDesignRules(b.container);
});

it('a kept name is selected when the dialog opens, and not again when its box is gone back to', () => {
  render(<NameSnapshotDialog initial="Before" onSave={vi.fn()} onCancel={vi.fn()} />);
  const input = screen.getByRole('textbox') as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
  input.setSelectionRange(6, 6);
  screen.getByRole('button', { name: t('common.cancel') }).focus();
  input.focus();
  expect([input.selectionStart, input.selectionEnd]).toEqual([6, 6]);
});
