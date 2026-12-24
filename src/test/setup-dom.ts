// SPDX-License-Identifier: MPL-2.0
// jsdom lacks layout APIs that ProseMirror calls; stub them with empty values.
// Also loaded by node-environment files, where there is no window and nothing to stub.
if (typeof window !== 'undefined') {
  const emptyRect = () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) }) as DOMRect;
  const emptyRects = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = emptyRects;
  Range.prototype.getBoundingClientRect = emptyRect;
  Element.prototype.getBoundingClientRect = emptyRect;
  document.elementFromPoint = () => null;
  Selection.prototype.modify = () => {};
}
