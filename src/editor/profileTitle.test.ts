// SPDX-License-Identifier: MPL-2.0
import { expect, it } from 'vitest';
import { nextTitle, titleFromNames } from './profileTitle';
import type { ProfileNames } from '../app/core';

const n = (p: Partial<ProfileNames>): ProfileNames => ({ first: null, surname: null, full: null, other: [], ...p });
const U = 'Untitled character';
const before = n({ first: 'Ana', surname: 'Ferreira' });
const after = n({ first: 'Ana', surname: 'Reis' });

it('follows the derived title', () => {
  expect(nextTitle('Ana Ferreira', before, after, U)).toBe('Ana Reis');
});

it('full name wins', () => {
  expect(titleFromNames(n({ first: 'Ana', surname: 'Reis', full: ' Ana Maria Reis ' }))).toBe('Ana Maria Reis');
  expect(titleFromNames(n({ first: ' Ana ', full: '  ' }))).toBe('Ana');
  expect(titleFromNames(n({ surname: 'Reis' }))).toBe('Reis');
  expect(titleFromNames(null)).toBe('');
});

it('starts following from the untitled title', () => {
  expect(nextTitle(U, null, n({ first: 'Ana' }), U)).toBe('Ana');
  expect(nextTitle(U, n({}), n({ surname: 'Reis' }), U)).toBe('Reis');
});

it('follows from the untitled title whatever the earlier names were', () => {
  expect(nextTitle(U, n({ first: 'Ana' }), n({ first: 'Bea' }), U)).toBe('Bea');
});

it('keeps a title the writer typed', () => {
  expect(nextTitle('The keeper', before, after, U)).toBeNull();
  expect(nextTitle('The keeper', null, after, U)).toBeNull();
});

it('never empties the title', () => {
  expect(nextTitle('Ana Ferreira', before, n({ first: ' ' }), U)).toBeNull();
  expect(nextTitle(U, null, null, U)).toBeNull();
});

it('a slash in a name is passed through', () => {
  expect(nextTitle(U, null, n({ first: 'Ana/Bea' }), U)).toBe('Ana/Bea');
});
