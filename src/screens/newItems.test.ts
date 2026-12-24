// SPDX-License-Identifier: MPL-2.0
import { expect, it } from 'vitest';
import type { FolderRole, TreeNode } from '../app/core';
import { preselectedKind, targetFolder } from './newItems';

const node = (id: string, kind: TreeNode['kind'], children: TreeNode[] = [], role?: FolderRole): TreeNode => ({ id, title: id, kind, children, role });
const tree = [
  node('man', 'folder', [node('part', 'folder', [node('ch', 'document')])], 'manuscript'),
  node('chars', 'folder', [], 'characters'),
  node('places', 'folder', [node('inner', 'folder')], 'places'),
  node('notes', 'folder', [], 'notes'),
];

it('note goes to Notes when nothing is selected', () => {
  expect(targetFolder(tree, null, 'note')).toBe('notes');
  expect(targetFolder(tree, null, 'character')).toBe('chars');
  expect(targetFolder(tree, null, 'place')).toBe('places');
  expect(targetFolder(tree, null, 'item')).toBe('man');
});

it('character goes to the selected folder', () => {
  expect(targetFolder(tree, 'part', 'character')).toBe('part');
});

it("place with a chapter selected goes to the chapter's folder", () => {
  expect(targetFolder(tree, 'ch', 'place')).toBe('part');
});

it('falls back to the first folder when there is no matching role', () => {
  const old = [node('a', 'folder'), node('b', 'folder')];
  expect(targetFolder(old, null, 'note')).toBe('a');
  expect(targetFolder([], null, 'note')).toBeNull();
});

it('preselects place inside a nested folder of Places', () => {
  expect(preselectedKind(tree, 'inner')).toBe('place');
  expect(preselectedKind(tree, 'chars')).toBe('character');
  expect(preselectedKind(tree, 'ch')).toBe('character');
  expect(preselectedKind(tree, null)).toBe('character');
});
