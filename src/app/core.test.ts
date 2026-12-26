// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, test } from 'vitest';
import { createNote, createProfile, saveProfileFacts } from './core';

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
