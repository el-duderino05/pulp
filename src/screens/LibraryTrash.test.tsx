// SPDX-License-Identifier: MPL-2.0
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it, vi } from 'vitest';
import LibraryTrash from './LibraryTrash';
import { t } from '../i18n/en';
import { expectDesignRules } from '../test/designRules';

afterEach(() => { cleanup(); clearMocks(); });

const entries = () => [
  { entryId: 'e1', projectId: 'p1', name: 'The Harbour', deletedAt: '2026-11-14T10:41:00Z' },
  { entryId: 'e2', projectId: 'p2', name: 'Essay drafts', deletedAt: '2026-11-13T09:00:00Z' },
];

function mock(list = entries()) {
  let current = list;
  const calls: { cmd: string; args: any }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === 'list_library_trash') return current;
    if (cmd === 'restore_project' || cmd === 'delete_library_trash_entry') {
      current = current.filter((r) => r.entryId !== (args as any).entry);
    }
    if (cmd === 'empty_library_trash') { current = []; return 2; }
    return null;
  });
  return calls;
}

it('Restore is a plain button, Delete forever and Empty trash are outlined with an icon, no main button', async () => {
  mock();
  const { container } = render(<LibraryTrash onBack={vi.fn()} />);
  await screen.findByText('The Harbour');
  for (const b of screen.getAllByRole('button', { name: t('trash.restore') })) {
    expect(b.classList.contains('btn')).toBe(true);
    expect(b.classList.contains('btn-main')).toBe(false);
  }
  for (const b of screen.getAllByRole('button', { name: t('trash.deleteForever') })) {
    expect(b.classList.contains('btn-destructive')).toBe(true);
    expect(b.querySelector('svg')).toBeTruthy();
  }
  const empty = screen.getByRole('button', { name: t('trash.emptyButton') });
  expect(empty.classList.contains('btn-destructive')).toBe(true);
  expect(empty.querySelector('svg')).toBeTruthy();
  expect(container.querySelector('.btn-main')).toBeNull();
  expectDesignRules(container);
});

it('restore calls the command and removes the row', async () => {
  const calls = mock();
  const user = userEvent.setup();
  render(<LibraryTrash onBack={vi.fn()} />);
  await screen.findByText('The Harbour');
  await user.click(screen.getAllByRole('button', { name: t('trash.restore') })[0]);
  await waitFor(() => expect(screen.queryByText('The Harbour')).toBeNull());
  expect(calls.find((c) => c.cmd === 'restore_project')!.args).toEqual({ entry: 'e1' });
});

it('an empty trash shows the message with a muted trash drawing', async () => {
  mock([]);
  const { container } = render(<LibraryTrash onBack={vi.fn()} />);
  const msg = await screen.findByText(t('trash.empty'));
  expect(msg.closest('.empty')!.querySelector('svg')).toBeTruthy();
  expect(container.querySelector('.btn-main')).toBeNull();
});

it('the permanent-delete confirmation passes the design rules and is final on Android', async () => {
  mock();
  const user = userEvent.setup();
  const { container } = render(<LibraryTrash onBack={vi.fn()} />);
  await screen.findByText('The Harbour');
  await user.click(screen.getAllByRole('button', { name: t('trash.deleteForever') })[0]);
  expect(screen.getByText(t('trash.confirmDelete', { title: 'The Harbour' }))).toBeTruthy();
  expectDesignRules(container);
  await user.click(screen.getByRole('button', { name: t('common.cancel') }));
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36');
  try {
    await user.click(screen.getAllByRole('button', { name: t('trash.deleteForever') })[0]);
    expect(screen.getByText(t('trash.confirmDeleteAndroid', { title: 'The Harbour' }))).toBeTruthy();
  } finally {
    vi.restoreAllMocks();
  }
});
