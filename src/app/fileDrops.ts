// SPDX-License-Identifier: MPL-2.0
// Tauri's own drop handling is off (field rows need HTML5 drag), so a file dropped on the window
// would be opened by the webview in place of Pulp, losing unsaved typing.
export function ignoreFileDrops(target: Window): () => void {
  const stop = (e: Event) => { if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault(); };
  target.addEventListener('dragover', stop);
  target.addEventListener('drop', stop);
  return () => { target.removeEventListener('dragover', stop); target.removeEventListener('drop', stop); };
}
