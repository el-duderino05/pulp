// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleShortcut, holdShortcuts, listCommands, registerCommand, runCommand } from './commands';

// Node environment has no KeyboardEvent; handleShortcut only reads these fields.
const ev = (key: string, mods: Partial<KeyboardEvent> = {}) => ({ key, ...mods }) as KeyboardEvent;
const offs:Array<() => void> = [];
const reg = (c: Parameters<typeof registerCommand>[0]) => {
  const off = registerCommand(c);
  offs.push(off);
  return off;
};
afterEach(() => {
  offs.splice(0).forEach((o) => o());
});

describe('command registry', () => {
  it('runs a registered command', async () => {
    const run = vi.fn();
    reg({ id: 'a', label: 'command.rename', run });
    await runCommand('a');
    expect(run).toHaveBeenCalledOnce();
  });
  it('does not run a disabled command', async () => {
    const run = vi.fn();
    reg({ id: 'a', label: 'command.rename', run, enabled: () => false });
    await runCommand('a');
    expect(run).not.toHaveBeenCalled();
  });
  it('throws on an unknown id', async () => {
    await expect(runCommand('nope')).rejects.toThrow();
  });
  it('runs the command bound to F2', () => {
    const run = vi.fn();
    reg({ id: 'r', label: 'command.rename', shortcut: 'F2', run });
    expect(handleShortcut(ev('F2'))).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(handleShortcut(ev('F3'))).toBe(false);
  });
  it('matches modifiers', () => {
    const run = vi.fn();
    reg({ id: 'n', label: 'command.rename', shortcut: 'Ctrl+N', run });
    expect(handleShortcut(ev('n'))).toBe(false);
    expect(handleShortcut(ev('n', { ctrlKey: true }))).toBe(true);
  });
  it('unregister removes the command', async () => {
    const off = reg({ id: 'a', label: 'command.rename', run: () => {} });
    off();
    expect(listCommands().some((c) => c.id === 'a')).toBe(false);
    await expect(runCommand('a')).rejects.toThrow();
  });
  it('lets a rejected async command reach the caller', async () => {
    reg({ id: 'a', label: 'command.rename', run: async () => { throw new Error('boom'); } });
    await expect(runCommand('a')).rejects.toThrow('boom');
  });
  it('routes a rejected shortcut command to onError', async () => {
    const onError = vi.fn();
    reg({ id: 'a', label: 'command.rename', shortcut: 'F2', run: async () => { throw new Error('boom'); } });
    expect(handleShortcut(ev('F2'), onError)).toBe(true);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' })));
  });
});

describe('Ctrl+\\ on five layouts', () => {
  // [layout, key, physical key, Alt]
  const yes: [string, string, string][] = [
    ['PT', '\\', 'Backquote'], ['PT', '~', 'Backslash'], ['ES', 'ç', 'Backslash'], ['FR', '*', 'Backslash'], ['DE', '#', 'Backslash'], ['PL', '\\', 'Backslash'],
  ];
  const no: [string, string, string][] = [['ES', '\\', 'Backquote'], ['FR', '\\', 'Digit8'], ['DE', '\\', 'Minus'], ['any', '\\', 'Backslash'], ['any', '#', 'Backslash']];
  const panel = () => {
    const run = vi.fn();
    reg({ id: 'panel.toggle', label: 'panel.name', shortcut: 'Ctrl+\\', code: 'Backslash', run });
    return run;
  };
  it.each(yes)('%s: Ctrl with %s on %s toggles, once', (_, key, code) => {
    const run = panel();
    expect(handleShortcut(ev(key, { ctrlKey: true, code }))).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });
  it.each(no)('%s: AltGr typing %s on %s does nothing', (_, key, code) => {
    const run = panel();
    expect(handleShortcut(ev(key, { ctrlKey: true, altKey: true, code }))).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it('wants the same Shift, and Ctrl', () => {
    const run = panel();
    expect(handleShortcut(ev('|', { ctrlKey: true, shiftKey: true, code: 'Backslash' }))).toBe(false);
    expect(handleShortcut(ev('#', { code: 'Backslash' }))).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it('leaves a press that is another command’s key to that command, enabled or not', () => {
    const run = panel();
    const other = vi.fn();
    let on = true;
    reg({ id: 'other', label: 'command.rename', shortcut: 'Ctrl+#', run: other, enabled: () => on });
    expect(handleShortcut(ev('#', { ctrlKey: true, code: 'Backslash' }))).toBe(true);
    on = false;
    expect(handleShortcut(ev('#', { ctrlKey: true, code: 'Backslash' }))).toBe(false);
    expect(other).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });
  it('Ctrl+K, Ctrl+O and Ctrl+Shift+F go by the letter, whatever the physical key', () => {
    for (const [shortcut, key, shiftKey] of [['Ctrl+K', 'k', false], ['Ctrl+O', 'o', false], ['Ctrl+Shift+F', 'F', true]] as const) {
      const run = vi.fn();
      reg({ id: shortcut, label: 'command.rename', shortcut, run });
      expect(handleShortcut(ev(key, { ctrlKey: true, shiftKey, code: 'Elsewhere' }))).toBe(true);
      expect(run).toHaveBeenCalledOnce();
    }
  });
});

describe('held shortcuts', () => {
  it('are taken and not run until let go', () => {
    const run = vi.fn();
    reg({ id: 'a', label: 'command.rename', shortcut: 'F2', run, enabled: () => true });
    const release = holdShortcuts();
    expect(handleShortcut(ev('F2'))).toBe(true);
    expect(handleShortcut(ev('a'))).toBe(false);
    expect(run).not.toHaveBeenCalled();
    release();
    handleShortcut(ev('F2'));
    expect(run).toHaveBeenCalledOnce();
  });
});
