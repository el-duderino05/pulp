// SPDX-License-Identifier: MPL-2.0
import type { FolderRole, ProfileKind, TreeNode } from '../app/core';

export type NewKind = 'note' | ProfileKind;

// Each kind's home folder. Items have none of their own, so they share Notes.
const HOME: Record<NewKind, FolderRole> = { note: 'notes', item: 'notes', character: 'characters', place: 'places' };

// From the top-level node down to the one with this id; empty when there is none.
function pathTo(nodes: TreeNode[], id: string | null): TreeNode[] {
  for (const n of nodes) {
    if (n.id === id) return [n];
    const below = pathTo(n.children, id);
    if (below.length) return [n, ...below];
  }
  return [];
}

/** The folder a new item goes in: the selected folder; else the kind's home folder by role, or the open item's
 *  own folder when that is inside the home; else (no such role, as in older projects) the open item's folder;
 *  else the first top-level folder. `selectedId` is the selected folder, or failing that the open item. */
export function targetFolder(tree: TreeNode[], selectedId: string | null, kind: NewKind): string | null {
  const path = pathTo(tree, selectedId);
  const at = path[path.length - 1];
  if (at?.kind === 'folder') return at.id;
  const own = [...path].reverse().find((n) => n.kind === 'folder');
  const folders = tree.filter((n) => n.kind === 'folder');
  const home = folders.find((f) => f.role === HOME[kind]);
  if (home) return own && path.includes(home) ? own.id : home.id;
  return own?.id ?? folders[0]?.id ?? null;
}

/** The profile kind highlighted in the + Profile menu: from the nearest top-level ancestor's role. */
export function preselectedKind(tree: TreeNode[], selectedId: string | null): ProfileKind {
  return pathTo(tree, selectedId)[0]?.role === 'places' ? 'place' : 'character';
}
