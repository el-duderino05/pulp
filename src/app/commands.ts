// SPDX-License-Identifier: MPL-2.0
import type { StringKey } from '../i18n/en';

export type Command = {
  id: string;
  label: StringKey;
  shortcut?: string;
  code?: string; // a physical key that also counts, with the same Ctrl and Shift and never with Alt
  run: () => void | Promise<void>;
  enabled?: () => boolean;
};

const commands = new Map<string, Command>();

export function registerCommand(c: Command): () => void {
  commands.set(c.id, c);
  return () => {
    if (commands.get(c.id) === c) commands.delete(c.id);
  };
}

export async function runCommand(id: string): Promise<void> {
  const c = commands.get(id);
  if (!c) throw new Error(`Unknown command: ${id}`);
  if (c.enabled && !c.enabled()) return;
  await c.run();
}

export function listCommands(): Command[] {
  return [...commands.values()];
}

/** For `enabled`: a command that would act behind an open dialog, or take the focus out of it, waits. */
export const noDialog = () => !document.querySelector('[aria-modal="true"]');

// Canonical form: "Ctrl+Shift+Alt+<key lowercased>"; Cmd counts as Ctrl.
const canon = (ctrl: boolean, shift: boolean, alt: boolean, key: string) =>
  [ctrl && 'ctrl', shift && 'shift', alt && 'alt', key.toLowerCase()].filter(Boolean).join('+');

function canonShortcut(s: string): string {
  const parts = s.split('+').map((p) => p.trim().toLowerCase());
  const key = parts[parts.length - 1];
  return canon(parts.includes('ctrl') || parts.includes('cmd'), parts.includes('shift'), parts.includes('alt'), key);
}

// A shortcut can't await its command, so a rejection goes to the active screen's error sink.
let errorSink: ((e: unknown) => void) | null = null;
export function setErrorSink(fn: (e: unknown) => void): () => void {
  errorSink = fn;
  return () => {
    if (errorSink === fn) errorSink = null;
  };
}

let held = 0;
/** While a box is up, a shortcut is taken and not run, or it would act behind it. Call the result to let go. */
export function holdShortcuts(): () => void {
  held++;
  return () => { held--; };
}

/** The commands a key press stands for: by the letter typed, and only when that is nobody's, by the physical key. */
function matching(e: KeyboardEvent): Command[] {
  const ctrl = e.ctrlKey || e.metaKey;
  const pressed = canon(ctrl, e.shiftKey, e.altKey, e.key);
  const byKey = listCommands().filter((c) => c.shortcut && canonShortcut(c.shortcut) === pressed);
  if (byKey.length || e.altKey || !e.code) return byKey; // Alt: AltGr types `\\` on many keyboards
  const physical = canon(ctrl, e.shiftKey, false, e.code);
  return listCommands().filter((c) => c.code && c.shortcut && canonShortcut(c.shortcut.replace(/[^+]+$/, c.code)) === physical);
}

export function handleShortcut(e: KeyboardEvent, onError: (e: unknown) => void = (x) => (errorSink ?? console.error)(x)): boolean {
  const found = matching(e);
  if (held) return found.length > 0;
  const c = found.find((c) => !c.enabled || c.enabled());
  if (!c) return false;
  runCommand(c.id).catch(onError);
  return true;
}
