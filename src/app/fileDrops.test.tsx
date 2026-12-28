// SPDX-License-Identifier: MPL-2.0
import { expect, it } from 'vitest';
import { ignoreFileDrops } from './fileDrops';

const drag = (on: Node, type: string, types: string[]) => {
  const e = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types } });
  on.dispatchEvent(e);
  return e.defaultPrevented;
};

it('nothing dragged in from outside replaces the app; text can still be dropped where one types', () => {
  document.body.innerHTML = '<p>page</p><input><textarea></textarea><div contenteditable="true"><p>body</p></div>';
  const [page, input, area, editor] = [...document.body.children];
  const editable = [input, area, editor, editor.firstElementChild!, editor.firstElementChild!.firstChild!];
  const off = ignoreFileDrops(window);
  for (const type of ['dragover', 'drop']) {
    for (const on of [page, ...editable]) expect(drag(on, type, ['Files'])).toBe(true);
    expect(drag(page, type, ['text/uri-list', 'text/plain'])).toBe(true); // a link would open in place of Pulp
    for (const on of editable) expect(drag(on, type, ['text/uri-list', 'text/plain'])).toBe(false);
  }
  off();
  expect(drag(page, 'drop', ['Files'])).toBe(false);
});

it('a link dropped on a button inside the text, which the editor leaves alone, is stopped', () => {
  document.body.innerHTML = '<div contenteditable="true"><p>body</p><div contenteditable="false"><button>…</button></div></div>';
  const off = ignoreFileDrops(window);
  for (const type of ['dragover', 'drop']) {
    expect(drag(document.querySelector('button')!, type, ['text/uri-list', 'text/plain'])).toBe(true);
    expect(drag(document.querySelector('p')!, type, ['text/plain'])).toBe(false);
  }
  off();
});

it('a link dropped on a read-only preview is stopped', () => {
  document.body.innerHTML = '<div class="preview"><div contenteditable="false"><p>body <a href="https://a.example">link</a></p></div></div>';
  const off = ignoreFileDrops(window);
  for (const type of ['dragover', 'drop']) {
    for (const on of [document.querySelector('p')!, document.querySelector('a')!.firstChild!]) expect(drag(on, type, ['text/uri-list', 'text/plain'])).toBe(true);
  }
  off();
});
