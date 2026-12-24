// SPDX-License-Identifier: MPL-2.0
import { expect, it } from 'vitest';
import type { FolderRole, TreeNode } from '../app/core';
import { preselectedKind, targetFolder } from './newItems';

const node = (id: string, kind: TreeNode['kind'], children: TreeNode[] = [], role?: FolderRole): TreeNode => ({ id, title: id, kind, children, role });
const tree = [
  node('man', 'folder', [node('part', 'folder', [node('ch', 'document')])], 'manuscript'),
  node('chars', 'folder', [node('villains', 'folder', [node('vic', 'document')])], 'characters'),
  node('places', 'folder', [node('inner', 'folder')], 'places'),
  node('notes', 'folder', [], 'notes'),
];

it('note goes to Notes when nothing is selected', () => {
  expect(targetFolder(tree, null, 'note')).toBe('notes');
  expect(targetFolder(tree, null, 'character')).toBe('chars');
  expect(targetFolder(tree, null, 'place')).toBe('places');
  expect(targetFolder(tree, null, 'item')).toBe('notes'); // Items have no folder of their own
});

it('character goes to the selected folder', () => {
  expect(targetFolder(tree, 'part', 'character')).toBe('part');
});

it('place with a chapter open goes to Places', () => {
  expect(targetFolder(tree, 'ch', 'place')).toBe('places');
});

it('a note with a chapter open goes to Notes', () => {
  expect(targetFolder(tree, 'ch', 'note')).toBe('notes');
});

it('a selected Manuscript folder still wins', () => {
  expect(targetFolder(tree, 'man', 'note')).toBe('man');
  expect(targetFolder(tree, 'man', 'character')).toBe('man');
});

it('a character with one open in a subfolder of Characters joins that subfolder', () => {
  expect(targetFolder(tree, 'vic', 'character')).toBe('villains');
});

it('an Item profile with a chapter open goes to Notes', () => {
  expect(targetFolder(tree, 'ch', 'item')).toBe('notes');
});

it("a tree with no roles and a chapter open uses the chapter's folder", () => {
  const old = [node('a', 'folder'), node('b', 'folder', [node('c', 'document')])];
  expect(targetFolder(old, 'c', 'note')).toBe('b');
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
