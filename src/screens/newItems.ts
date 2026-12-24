// SPDX-License-Identifier: MPL-2.0
import type { FolderRole, ProfileKind, TreeNode } from '../app/core';

export type NewKind = 'note' | ProfileKind;

const ROLE: Partial<Record<NewKind, FolderRole>> = { note: 'notes', character: 'characters', place: 'places' };

// From the top-level node down to the one with this id; empty when there is none.
function pathTo(nodes: TreeNode[], id: string | null): TreeNode[] {
  for (const n of nodes) {
    if (n.id === id) return [n];
    const below = pathTo(n.children, id);
    if (below.length) return [n, ...below];
  }
  return [];
}

/** The folder a new item goes in: the selected folder, or the selected item's folder;
 *  else the top-level folder with the matching role (notes / characters / places);
 *  else the first top-level folder. */
export function targetFolder(tree: TreeNode[], selectedId: string | null, kind: NewKind): string | null {
  const near = pathTo(tree, selectedId).reverse().find((n) => n.kind === 'folder');
  if (near) return near.id;
  const folders = tree.filter((n) => n.kind === 'folder');
  return (folders.find((f) => ROLE[kind] && f.role === ROLE[kind]) ?? folders[0])?.id ?? null;
}

/** The profile kind highlighted in the + Profile menu: from the nearest top-level ancestor's role. */
export function preselectedKind(tree: TreeNode[], selectedId: string | null): ProfileKind {
  return pathTo(tree, selectedId)[0]?.role === 'places' ? 'place' : 'character';
}
