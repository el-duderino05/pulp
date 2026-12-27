// SPDX-License-Identifier: MPL-2.0
import { useCallback, useMemo, useRef, useState } from 'react';
import { projectEntries, projectView, type Entry, type TreeNode } from '../app/core';
import { fuzzyMatch } from '../app/fuzzy';
import type { LinkChoice } from '../editor/links';

/** Every item a link can point to: not folders, nor items whose file is missing. */
function linkable(nodes: TreeNode[], folder = '', out = new Map<string, LinkChoice>()): Map<string, LinkChoice> {
  for (const { id, title, kind, children, itemType, profileKind } of nodes) {
    if (kind === 'document') out.set(id, { id, title, folder, itemType, profileKind });
    linkable(children, title, out);
  }
  return out;
}

const MAX_CHOICES = 8;

/** The items that fit `query` best, by title or by any of their names; without a query, those opened last. */
export function rank(items: Map<string, LinkChoice>, entries: Map<string, Entry>, recent: string[], query: string): LinkChoice[] {
  if (!query.trim()) return recent.flatMap((id) => items.get(id) ?? []).slice(0, MAX_CHOICES);
  return [...items.values()]
    .map((item) => ({ item, score: Math.max(...[item.title, ...(entries.get(item.id)?.names ?? [])].map((name) => fuzzyMatch(query, name)?.score ?? 0)) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score) // stable: equal ones keep the tree's order
    .slice(0, MAX_CHOICES)
    .map(({ item }) => item);
}

/** Joins the tree (titles, types, folders, what exists) with the index (names, headings), by item ID. */
export function useEntries(project: string, tree: TreeNode[], openId: string | null) {
  const [entries, setEntries] = useState<Map<string, Entry>>(() => new Map());
  const [recent, setRecent] = useState<string[]>([]);
  const loads = useRef(0);
  const load = useCallback(async () => {
    const mine = ++loads.current;
    const latest = () => mine === loads.current; // an older call may answer, or fail, after a newer one
    try {
      await Promise.all([
        projectEntries(project).then((list) => { if (latest()) setEntries(new Map(list.map((entry) => [entry.id, entry]))); }),
        projectView(project).then((view) => { if (latest()) setRecent(view.recent); }),
      ]);
    } catch (e) {
      if (latest()) throw e;
    }
  }, [project]);
  const items = useMemo(() => linkable(tree), [tree]);
  const find = useCallback((id: string) => items.get(id) ?? null, [items]);
  const choices = useCallback((query: string) => rank(items, entries, recent.filter((id) => id !== openId), query), [items, entries, recent, openId]);
  return { entries, items, recent, load, find, choices };
}
