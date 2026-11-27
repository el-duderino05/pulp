// SPDX-License-Identifier: MPL-2.0
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import Project from '../screens/Project';
import type { OpenedProject, TreeNode } from '../app/core';
import { normalizeDoc, serializeBody } from '../markdown';
import Editor from './Editor';

afterEach(() => { cleanup(); clearMocks(); vi.useRealTimers(); });

type Call = { cmd: string; args: any };
function mock(over: Record<string, (args: any) => unknown> = {}) {
  const calls: Call[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd in over) return over[cmd](args);
    if (cmd === 'project_tree') return tree();
    if (cmd === 'read_document') return { title: `Title ${(args as any).id}`, body: `Body of ${(args as any).id}` };
    return null;
  });
  return calls;
}
const d = (id: string, title: string): TreeNode => ({ id, title, kind: 'document', children: [] });
const tree = (): TreeNode[] => [{ id: 'f1', title: 'Manuscript', kind: 'folder', children: [d('d1', 'Chapter 1'), d('d2', 'Chapter 2')] }];
const noReport = { found: [], missing: [], duplicates: [], copies: [], conflicts: [], recreated: [] };
const opened: OpenedProject = { id: 'p1', name: 'P', path: '/p', sync: null, tree: tree(), report: noReport, firstDocument: 'd1' };
const sent = (calls: Call[], cmd: string) => calls.filter((c) => c.cmd === cmd);

function mountEditor(body = 'Hello') {
  const calls = mock();
  let ed!: TiptapEditor;
  render(<Editor project="p1" id="d1" doc={{ title: 'Chapter 1', body }} onState={() => {}} onEdited={() => {}} onWords={() => {}} onReady={(e) => { ed = e; }} />);
  return { calls, ed: () => ed };
}

it('shows the body as editable text', async () => {
  mock();
  render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox');
  expect(within(box).getByText('Body of d1')).toBeTruthy();
  expect(box.getAttribute('aria-multiline')).toBe('true');
  expect(box.getAttribute('aria-label')).toBe('Title d1');
});

it('opening and closing without typing makes no save call', async () => {
  const calls = mock();
  const user = userEvent.setup();
  const { unmount } = render(<Project opened={opened} onBack={vi.fn()} />);
  await screen.findByText('Body of d1');
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await screen.findByText('Body of d2');
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 1' }));
  await screen.findByText('Body of d1');
  unmount();
  expect(sent(calls, 'save_document')).toEqual([]);
});

it('typing saves after 2 s with the canonical body', async () => {
  const { calls, ed } = mountEditor();
  await waitFor(() => expect(ed()).toBeTruthy());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  act(() => { ed().commands.insertContentAt(ed().state.doc.content.size - 1, 'Hi'); });
  await act(async () => { vi.advanceTimersByTime(1900); });
  expect(sent(calls, 'save_document')).toEqual([]);
  await act(async () => { vi.advanceTimersByTime(200); });
  const saves = sent(calls, 'save_document');
  expect(saves).toHaveLength(1);
  expect(saves[0].args).toEqual({ project: 'p1', id: 'd1', body: serializeBody(normalizeDoc(ed().getJSON() as any)) });
  expect(saves[0].args.body).toContain('Hi');
});

it('switching documents flushes first', async () => {
  const order: string[] = [];
  const calls = mock({
    save_document: () => { order.push('save'); },
    read_document: (a) => { order.push(`read ${a.id}`); return { title: `Title ${a.id}`, body: `Body of ${a.id}` }; },
  });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox');
  await user.click(box);
  await user.keyboard('x');
  order.length = 0;
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await screen.findByText('Body of d2');
  expect(order).toEqual(['save', 'read d2']);
  expect(sent(calls, 'save_document')[0].args.id).toBe('d1');
});

it('a failed flush on switch keeps the document and warns', async () => {
  const calls = mock({ save_document: () => { throw { code: 'DiskFull' }; } });
  const user = userEvent.setup();
  render(<Project opened={opened} onBack={vi.fn()} />);
  await user.click(await screen.findByRole('textbox'));
  await user.keyboard('x');
  await user.click(screen.getByRole('treeitem', { name: 'Chapter 2' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain("couldn't save"));
  expect(sent(calls, 'read_document').some((c) => c.args.id === 'd2')).toBe(false);
  expect(screen.getByRole('textbox').textContent).toContain('x');
});

it('body markup is never HTML', async () => {
  mock({ read_document: () => ({ title: 'T', body: '<b>x</b>' }) });
  const { container } = render(<Project opened={opened} onBack={vi.fn()} />);
  const box = await screen.findByRole('textbox');
  expect(box.textContent).toContain('<b>x</b>');
  expect(container.querySelector('[role="textbox"] b')).toBeNull();
});
