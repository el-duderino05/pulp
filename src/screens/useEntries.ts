// SPDX-License-Identifier: MPL-2.0
import { useCallback, useMemo, useState } from 'react';
import { projectEntries, type Entry, type TreeNode } from '../app/core';
import type { LinkChoice } from '../editor/links';

/** Every item a link can point to: not folders, nor items whose file is missing. */
function choices(nodes: TreeNode[], folder = '', out = new Map<string, LinkChoice>()): Map<string, LinkChoice> {
  for (const { id, title, kind, children, itemType, profileKind } of nodes) {
    if (kind === 'document') out.set(id, { id, title, folder, itemType, profileKind });
    choices(children, title, out);
  }
  return out;
}

/** Joins the tree (titles, types, folders, what exists) with the index (names, headings), by item ID. */
export function useEntries(project: string, tree: TreeNode[]) {
  const [entries, setEntries] = useState<Map<string, Entry>>(() => new Map());
  const load = useCallback(async () => {
    setEntries(new Map((await projectEntries(project)).map((entry) => [entry.id, entry])));
  }, [project]);
  const items = useMemo(() => choices(tree), [tree]);
  const find = useCallback((id: string) => items.get(id) ?? null, [items]);
  return { entries, load, find };
}
