// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, renderHook } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it } from 'vitest';
import type { TreeNode } from '../app/core';
import { useEntries } from './useEntries';

afterEach(() => { cleanup(); clearMocks(); });

const tree = ['a', 'b'].map((id) => ({ id, title: id.toUpperCase(), kind: 'document', children: [] })) as unknown as TreeNode[];

/** Two loads, where every answer waits to be given. */
function twoLoads() {
  const asked: Record<string, { answer: (v: unknown) => void; fail: (e: unknown) => void }[]> = { project_entries: [], project_view: [] };
  mockIPC((cmd) => new Promise((answer, fail) => { asked[cmd].push({ answer, fail }); }));
  const { result } = renderHook(() => useEntries('p', tree, null));
  let old!: Promise<void>, newer!: Promise<void>;
  act(() => { old = result.current.load(); newer = result.current.load(); });
  const answer = (n: number, id: string) => {
    asked.project_entries[n].answer([{ id, names: ['Nana'], headings: [] }]);
    asked.project_view[n].answer({ panelOpen: false, recent: [id] });
  };
  return { result, asked, old, newer, answer };
}

it('an older answer that comes late does not replace a newer one', async () => {
  const { result, old, newer, answer } = twoLoads();
  await act(async () => { answer(1, 'b'); await newer; });
  await act(async () => { answer(0, 'a'); await old; });
  expect(result.current.choices('nana').map((c) => c.id)).toEqual(['b']);
  expect(result.current.choices('').map((c) => c.id)).toEqual(['b']);
});

it('an older failure is ignored; the latest one is reported', async () => {
  const { asked, old, newer } = twoLoads();
  await act(async () => { asked.project_entries[0].fail(new Error('old')); await expect(old).resolves.toBeUndefined(); });
  await act(async () => { asked.project_view[1].fail(new Error('new')); await expect(newer).rejects.toThrow('new'); });
});
