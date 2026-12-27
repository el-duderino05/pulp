// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { mayTake } from './focus';

afterEach(() => { document.body.innerHTML = ''; });
const at = (id: string) => document.getElementById(id)!;

it('takes the focus only from nowhere or from where it was asked, and never past a layer or dialog', () => {
  document.body.innerHTML = '<button id="from"></button><input id="field"><div id="layer" role="dialog" hidden><input id="in"></div>';
  expect(mayTake()).toBe(true);
  at('from').focus();
  expect(mayTake()).toBe(false);
  expect(mayTake(at('from'))).toBe(true);
  at('field').focus();
  expect(mayTake(at('from'))).toBe(false);
  at('field').blur();
  at('layer').hidden = false;
  expect(mayTake(at('from'))).toBe(false); // came up since
  expect(mayTake(at('in'))).toBe(true); // asked from inside it
  expect(mayTake(at('layer'))).toBe(true); // it is what is going away
});
