// SPDX-License-Identifier: MPL-2.0
import { expect, it } from 'vitest';
import { ignoreFileDrops } from './fileDrops';

const drag = (type: string, types: string[]) => {
  const e = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types } });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
};

it('a file dragged in from outside never replaces the app; other drags are left alone', () => {
  const off = ignoreFileDrops(window);
  for (const type of ['dragover', 'drop']) {
    expect(drag(type, ['Files'])).toBe(true);
    expect(drag(type, ['text/plain'])).toBe(false);
  }
  off();
  expect(drag('drop', ['Files'])).toBe(false);
});
