// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, test } from 'vitest';
import {
  createNote,
  createProfile,
  linksTo,
  noteOpened,
  projectEntries,
  projectView,
  saveProfileFacts,
  searchItem,
  searchProject,
  setPanelOpen,
} from './core';

afterEach(() => clearMocks());

test('note and profile bindings send the command arguments', async () => {
  const calls: unknown[] = [];
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    return 'id';
  });
  await createProfile('p', 'f', 'T', 'place');
  await createNote('p', 'f', 'N');
  await saveProfileFacts('p', 'i', null, [{ label: 'Age', value: '34' }]);
  expect(calls).toEqual([
    ['create_profile', { project: 'p', folder: 'f', title: 'T', profileKind: 'place' }],
    ['create_note', { project: 'p', folder: 'f', title: 'N' }],
    ['save_profile_facts', { project: 'p', id: 'i', names: null, fields: [{ label: 'Age', value: '34' }] }],
  ]);
});

test('index and device bindings send the command arguments', async () => {
  const calls: unknown[] = [];
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    return cmd === 'search_item' ? null : cmd === 'project_view' ? { panelOpen: true, recent: ['i'] } : [];
  });
  await projectEntries('p');
  await searchProject('p', 'q');
  expect(await searchItem('p', 'q', 'i')).toBeNull();
  await linksTo('p', 'i');
  expect(await projectView('p')).toEqual({ panelOpen: true, recent: ['i'] });
  await noteOpened('p', 'i');
  await setPanelOpen('p', false);
  expect(calls).toEqual([
    ['project_entries', { project: 'p' }],
    ['search_project', { project: 'p', query: 'q' }],
    ['search_item', { project: 'p', query: 'q', id: 'i' }],
    ['links_to', { project: 'p', id: 'i' }],
    ['project_view', { project: 'p' }],
    ['note_opened', { project: 'p', id: 'i' }],
    ['set_panel_open', { project: 'p', open: false }],
  ]);
});

test('block indexes and headings become the text the callers expect', async () => {
  const sent = {
    id: 'i',
    titleMarks: [[0, 1]],
    hitCount: 3,
    hits: [
      { kind: 'body', text: 'b', marks: [[0, 1]], place: { block: 1, nth: 2, start: 3, end: 4 } },
      { kind: 'detail', text: 'd', marks: [], place: null },
    ],
    blocks: ['first', 'second'],
  };
  const want = {
    id: 'i',
    titleMarks: [[0, 1]],
    hitCount: 3,
    hits: [
      { kind: 'body', text: 'b', marks: [[0, 1]], place: { block: 'second', nth: 2, start: 3, end: 4 } },
      { kind: 'detail', text: 'd', marks: [], place: null },
    ],
  };
  mockIPC((cmd) => {
    if (cmd === 'project_entries') return [{ id: 'i', names: ['N'], headings: [{ text: 'H', nth: 1 }] }];
    return cmd === 'search_item' ? sent : [sent];
  });
  expect(await searchProject('p', 'q')).toStrictEqual([want]);
  expect(await searchItem('p', 'q', 'i')).toStrictEqual(want);
  expect(await linksTo('p', 'i')).toStrictEqual([want]);
  expect(await projectEntries('p')).toStrictEqual([
    { id: 'i', names: ['N'], headings: [{ block: 'H', nth: 1, start: 0, end: 0 }] },
  ]);
});
