// SPDX-License-Identifier: MPL-2.0
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MoveDialog from './MoveDialog';

afterEach(cleanup);
const folder = (id: string) => ({ id, title: id, depth: 0 });

it.each([
  [[folder('here'), folder('there')], 'there'],
  [[folder('here')], 'Cancel'],
])('takes the focus when the first folder is the one the item is in', (folders, name) => {
  render(<MoveDialog folders={folders} currentId="here" onPick={vi.fn()} onCancel={vi.fn()} />);
  expect(document.activeElement).toBe(screen.getByRole('button', { name }));
});
