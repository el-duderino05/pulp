// SPDX-License-Identifier: MPL-2.0
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TreeNode } from '../app/core';
import Tree from './Tree';

afterEach(cleanup);
const leaf = (title: string, itemType?: TreeNode['itemType'], profileKind?: string): TreeNode =>
  ({ id: title, title, kind: 'document', children: [], itemType, profileKind });

it('each item type shows its icon', () => {
  const nodes = [leaf('Old'), leaf('Doc', 'document'), leaf('Idea', 'note'), leaf('Ana', 'profile', 'character'),
    leaf('Pier', 'profile', 'place'), leaf('Lamp', 'profile', 'item'), leaf('Later', 'profile', 'contact')];
  render(<Tree nodes={nodes} selectedId="Idea" onSelect={vi.fn()} onAction={vi.fn()} />);
  const icon = (name: string) => screen.getByRole('treeitem', { name }).querySelector('svg')!;
  expect(nodes.map((n) => icon(n.title).getAttribute('data-icon'))).toEqual(
    ['file-text', 'file-text', 'note', 'user', 'map-pin', 'cube', 'user']);
  expect(icon('Idea').getAttribute('fill')).toBe('var(--teal)');
  expect(icon('Ana').getAttribute('fill')).toBe('var(--muted)');
});

it('opens a collapsed folder to show a newly selected item', async () => {
  const nodes: TreeNode[] = [{ id: 'f', title: 'Notes', kind: 'folder', children: [leaf('Idea', 'note')] }];
  const view = (selectedId: string) => <Tree nodes={nodes} selectedId={selectedId} onSelect={vi.fn()} onAction={vi.fn()} />;
  const { rerender } = render(view('f'));
  screen.getByRole('treeitem', { name: 'Notes' }).click();
  await vi.waitFor(() => expect(screen.queryByRole('treeitem', { name: 'Idea' })).toBeNull());
  rerender(view('Idea'));
  expect(screen.getByRole('treeitem', { name: 'Idea' })).toBeTruthy();
});

it.each([{ isComposing: true }, { keyCode: 229 }])('the key that ends an accent does not end a rename: %o', (how) => {
  const onRename = vi.fn();
  render(<Tree nodes={[leaf('Ana')]} selectedId="Ana" onSelect={vi.fn()} onAction={vi.fn()} renamingId="Ana" onRename={onRename} />);
  for (const key of ['Enter', 'Escape']) fireEvent.keyDown(screen.getByRole('textbox'), { key, ...how });
  expect(onRename).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(onRename).toHaveBeenCalledWith('Ana', 'Ana');
});
