// SPDX-License-Identifier: MPL-2.0
// Tauri's own drop handling is off (field rows need HTML5 drag), so a file or link dropped on the window
// would be opened by the webview in place of Pulp, losing unsaved typing.
const EDITABLE = 'input, textarea, [contenteditable="true"]';

export function ignoreFileDrops(target: Window): () => void {
  const stop = (e: Event) => {
    const node = e.target as Node;
    const el = node instanceof Element ? node : node.parentElement; // a drag over text can target the text node
    // Files are stopped everywhere; anything else only where it would not just be typed in.
    // The nearest one decides: a button inside the text is not editable, and the editor ignores what lands on it.
    const typedIn = el?.closest('input, textarea, [contenteditable]')?.matches(EDITABLE);
    if ((e as DragEvent).dataTransfer?.types.includes('Files') || !typedIn) e.preventDefault();
  };
  target.addEventListener('dragover', stop);
  target.addEventListener('drop', stop);
  return () => { target.removeEventListener('dragover', stop); target.removeEventListener('drop', stop); };
}
