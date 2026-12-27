// SPDX-License-Identifier: MPL-2.0
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  closeProject, createDocument, createFolder, createNote, createProfile, listProjectTrash, listSnapshots, moveDocument, noteOpened, projectTree, projectView, readDocument,
  renameNode, reorderNode, restoreSnapshot, setPanelOpen, takeSnapshot, trashNode,
  type DocumentView, type OpenedProject, type Place, type SnapshotRow, type TreeNode,
} from '../app/core';
import { mayTake, onScreen } from '../app/focus';
import { listCommands, noDialog, registerCommand, runCommand, setErrorSink, type Command } from '../app/commands';
import { friendlyMessage } from '../app/errors';
import ErrorBanner from '../components/ErrorBanner';
import Editor, { type EditorHandle } from '../editor/Editor';
import type { SaveState } from '../editor/autosave';
import { cursorAtEnd } from '../editor/extensions';
import type { LinkHost } from '../editor/links';
import { NameSnapshotDialog, SnapshotList } from '../editor/SnapshotDialogs';
import { SnapshotClock } from '../editor/snapshotClock';
import { wordsLabel } from '../editor/words';
import { watchMedia } from '../app/theme';
import { t } from '../i18n/en';
import { cleanHref } from '../markdown';
import ContextMenu from '../components/ContextMenu';
import Drawer from '../components/Drawer';
import { CameraIcon, CaretDownIcon, ClockIcon, CloudIcon, MenuIcon, PlusIcon, SearchIcon, SidebarIcon, TrashIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import MoveDialog, { foldersOf } from '../components/MoveDialog';
import Notice from '../components/Notice';
import Tree, { type TreeAction } from '../components/Tree';
import { preselectedKind, targetFolder, type NewKind } from './newItems';
import ProjectTrash from './ProjectTrash';
import QuickSwitcher from './QuickSwitcher';
import SearchPane from './SearchPane';
import SidePanel from './SidePanel';
import { useEntries } from './useEntries';

const STATUS: Record<SaveState, 'editor.saved' | 'editor.saving' | 'editor.unsaved'> = {
  saved: 'editor.saved', saving: 'editor.saving', unsaved: 'editor.unsaved', failed: 'editor.unsaved',
};

type Found = { node: TreeNode; parent: TreeNode | null; siblings: TreeNode[]; index: number };
function find(nodes: TreeNode[], id: string | null, parent: TreeNode | null = null): Found | null {
  if (!id) return null;
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.id === id) return { node, parent, siblings: nodes, index };
    const hit = find(node.children, id, node);
    if (hit) return hit;
  }
  return null;
}

const makeItem = (project: string, folder: string, title: string, kind: NewKind) =>
  kind === 'note' ? createNote(project, folder, title) : createProfile(project, folder, title, kind);

// The commands that act on the row selected in the tree: the quick switcher names it, as the tree may be out of sight.
const ON_ROW = /^project\.(rename|moveUp|moveDown|moveToFolder|trash)$/;

const PROFILE_KINDS = ['character', 'place', 'item'] as const;

const NARROW = '(max-width: 720px)';
const TIGHT = '(max-width: 1100px)'; // the tree, the page and the side panel do not fit beside each other
// False where matchMedia is missing (tests, old webviews).
function useMedia(query: string) {
  const mql = () => (typeof window.matchMedia === 'function' ? window.matchMedia(query) : null);
  const [matches, setMatches] = useState(() => mql()?.matches ?? false);
  useEffect(() => {
    const m = mql();
    if (!m) return;
    const on = () => setMatches(m.matches);
    on();
    return watchMedia(m, on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  return matches;
}

export default function Project({ opened, onBack }: { opened: OpenedProject; onBack: () => void }) {
  const pid = opened.id;
  const [tree, setTree] = useState(opened.tree);
  const [selectedId, setSelectedId] = useState<string | null>(opened.firstDocument);
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { find: findItem, choices, load: loadEntries, entries, items, recent } = useEntries(pid, tree, openId);
  useEffect(() => { editorRef.current?.linksChanged(); }, [tree]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [trashCount, setTrashCount] = useState(0);
  const [view, setView] = useState<'project' | 'trash'>('project');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const editorRef = useRef<EditorHandle>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null); // its own: a click that follows the blur must not clear it
  const renaming = useRef<Promise<void> | null>(null); // a title rename still on its way
  const titleLost = useRef(false); // one failed: Back and close stop once, or the error goes with the screen
  const titleFocus = useRef<string | null>(null); // the new item whose title takes the cursor, once
  const [kindMenu, setKindMenu] = useState(false);
  const profileRef = useRef<HTMLButtonElement>(null);
  const closeKindMenu = useCallback(() => { setKindMenu(false); profileRef.current?.focus(); }, []);
  const [naming, setNaming] = useState(false);
  const [listing, setListing] = useState<SnapshotRow[] | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [mode, setMode] = useState<'write' | 'revise'>('revise'); // not persisted: a project always opens in Revise
  const [words, setWords] = useState(0);
  const [where, setWhere] = useState(false);
  const whereRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const narrow = useMedia(NARROW);
  const tight = useMedia(TIGHT) || narrow;
  // The side panel stands beside the page, and the project remembers that. In Write or a tight window it lies over
  // the page instead, only when asked for and only until it is put away.
  const floats = mode === 'write' || tight;
  const [docked, setDocked] = useState(false);
  const [floating, setFloating] = useState(false);
  const panelShown = floats ? floating : docked;
  const panelWanted = useRef(false); // ahead of `panelShown` while the text is being saved
  const panelTouched = useRef(false); // the remembered state came too late to matter
  const panelRef = useRef<HTMLDivElement>(null);
  const panelBtn = useRef<HTMLButtonElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null); // had the focus before the floating panel took it
  const [preview, setPreview] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const diskChanged = useCallback(() => setVersion((v) => v + 1), []); // the panel reads again
  const [drawer, setDrawer] = useState(false);
  const drawerBtn = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const refocus = useRef<Element | null>(null);
  const [rev, setRev] = useState(0); // a restore remounts the editor with the restored text
  const clockRef = useRef<SnapshotClock | null>(null);
  const focusFirst = useRef(true); // a project's first document takes the cursor
  const jump = useRef<{ place?: Place | null } | null>(null); // the next item to appear was chosen in the side panel
  const quitAnyway = useRef(false); // set after a close was blocked by a failed save; the next close quits
  const closing = useRef(false); // a close request that arrives while another is handled is ignored
  // The window is going, so no item takes typing, not even one that is drawn from now on. Only a failed close ends it.
  const [quitting, setQuitting] = useState(false);
  // Search stands in the tree's place. In Write or a narrow window it lies over the page instead, and can be out of
  // sight (`searchUp` false) with its list kept.
  const [searching, setSearching] = useState(false);
  const [searchUp, setSearchUp] = useState(false);
  const [searchAway, setSearchAway] = useState(false); // a command needed the tree, so docked search stands aside
  const overlay = narrow || mode === 'write';
  const searchShown = searching && (overlay ? searchUp : !searchAway);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchCame = useRef<HTMLElement | null>(null); // had the focus before search took it
  // Counts what is opened, closed or redrawn, so the late end of a choice leaves alone what has changed since.
  const layers = useRef(0);
  const ifUntouched = (then: () => void) => { const n = layers.current; return () => { if (n === layers.current) then(); }; };
  // The quick switcher, with what stood when it opened: where the focus goes back to, and what could run.
  const [switcher, setSwitcher] = useState<{ from: HTMLElement | null; commands: Command[]; row: string | null } | null>(null);
  useEffect(() => { setSwitcher(null); }, [view]); // or it would be back after the Trash view
  // Commands read the latest state through this, so they can be registered once per view.
  const live = useRef({ tree, selectedId, openId, floats, mode, tight, panelShown });
  live.current = { tree, selectedId, openId, floats, mode, tight, panelShown };

  // What had the focus when the person last chose something to do: what it brings may take the focus from there only.
  const chosen = useRef<Element | null>(null);

  // Whether what a choice opens, and focuses, may still come up. A layer may lie behind it, so not the full rule.
  const mayOpen = () => {
    const a = document.activeElement;
    return (!onScreen(a) || a === chosen.current) && noDialog();
  };

  // Used since: the choice no longer owns it.
  useEffect(() => {
    const used = (e: Event) => {
      const el = e.target as Element;
      // Not a second press on a button (a double click); not a held key.
      if (!chosen.current?.contains(el) || (e as KeyboardEvent).repeat || (e.type === 'pointerdown' && !el.closest('input, textarea, [contenteditable="true"]'))) return;
      chosen.current = null;
    };
    const types = ['keydown', 'input', 'pointerdown', 'focusin'];
    types.forEach((type) => document.addEventListener(type, used, true));
    return () => types.forEach((type) => document.removeEventListener(type, used, true));
  }, []);

  const running = useRef<Promise<void>>(Promise.resolve()); // the action in hand
  const waiting = useRef<Promise<void>>(Promise.resolve()); // names entered during one

  // One action at a time; a failure shows a friendly message and leaves the tree as it was.
  const act = useCallback((fn: () => Promise<void>) => {
    if (busyRef.current) return Promise.resolve();
    busyRef.current = true;
    chosen.current = onScreen(document.activeElement) ? document.activeElement : null;
    setBusy(true);
    setError(null);
    return (running.current = (async () => {
      try {
        await renaming.current; // tree changes never overlap a title rename
        await fn();
      } catch (e) {
        setError(friendlyMessage(e));
      } finally {
        busyRef.current = false;
        // Now, with all the action changed: Back or the trash must find the new item to lock, not the one it replaces.
        flushSync(() => setBusy(false));
      }
    })());
  }, []);

  const stopForLostTitle = () => {
    const stop = titleLost.current;
    titleLost.current = false;
    return stop;
  };

  // The path popover: Escape or a click outside closes it; focus goes back to the name.
  useEffect(() => {
    if (!where) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); setWhere(false); whereRef.current?.focus(); } };
    const away = (e: MouseEvent) => {
      const n = e.target as Node;
      if (!popRef.current?.contains(n) && !whereRef.current?.contains(n)) setWhere(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', away);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', away); };
  }, [where]);

  // From what is going away: to the first of these still on screen, otherwise to the text at its cursor.
  const handBack = (gone: Element | null, ...to: (HTMLElement | null)[]) => {
    const follows = document.activeElement === chosen.current;
    const el = to.find(onScreen);
    if (el && !el.classList.contains('ProseMirror')) el.focus({ preventScroll: true });
    // Only here does being inside count: what had the focus is going away with its layer.
    else if (el || mayTake(gone?.contains(document.activeElement) ? document.activeElement : gone)) editorRef.current?.focusNow();
    if (follows) chosen.current = document.activeElement; // the choice goes where its focus went
  };
  const toggleDrawer = () => {
    if (drawer && !searchShown) { closeDrawer(); return; }
    if (floats && panelWanted.current) void setPanel(false); // one thing over the page at a time
    setSearchUp(false);
    layers.current++;
    setDrawer(true);
  };
  const closeDrawer = () => { layers.current++; setDrawer(false); drawerBtn.current?.focus(); };
  useEffect(() => { if (!narrow || mode === 'write') setDrawer(false); }, [narrow, mode]);

  useEffect(() => { panelWanted.current = panelShown; }, [panelShown]);
  useEffect(() => { setFloating(false); }, [mode, tight]);
  useEffect(() => { layers.current++; }, [mode, narrow, tight]);
  useEffect(() => {
    projectView(pid).then((v) => { if (!panelTouched.current) setDocked(!!v?.panelOpen); }).catch(() => {}); // stays closed
  }, [pid]);

  const setPanel = async (show: boolean) => {
    layers.current++;
    panelWanted.current = show;
    const { mode: askedIn, tight: askedTight } = live.current;
    const from = document.activeElement;
    // The index then has the latest words. A failed save shows its own banner, and the panel what was saved before.
    if (show) await editorRef.current?.flush();
    if (panelWanted.current !== show) return; // changed their mind meanwhile
    // Another layout, a dialog or the switcher up by now, or (floating, it takes the focus) something else in use: not asked for here.
    const now = document.activeElement;
    if (show && (live.current.mode !== askedIn || live.current.tight !== askedTight || !noDialog() || (live.current.floats && onScreen(now) && now !== from))) {
      panelWanted.current = live.current.panelShown;
      return;
    }
    if (!show) setPreview(null); // the Drawer hands the focus back
    if (show && live.current.floats) {
      // What it replaces goes only now that it has the focus, and leaves it its own way back.
      const a = document.activeElement as HTMLElement | null;
      if (!panelRef.current?.contains(a)) {
        cameFrom.current = a?.closest('.search-over') ? searchCame.current : a?.closest('.project-drawer') ? drawerBtn.current : a;
      }
      flushSync(() => setFloating(true));
      flushSync(() => { setSearchUp(false); setDrawer(false); });
      return;
    }
    if (live.current.floats) { setFloating(false); return; }
    panelTouched.current = true;
    setDocked(show);
    setPanelOpen(pid, show).catch(() => {}); // only how the project opens next time depends on it
  };
  const togglePanel = useRef(() => {});
  togglePanel.current = () => { void setPanel(!panelWanted.current); };
  const openSearch = useRef(() => {});
  openSearch.current = () => {
    layers.current++;
    const a = document.activeElement as HTMLElement | null;
    if (!searchRef.current?.contains(a)) searchCame.current = floats && panelRef.current?.contains(a) ? cameFrom.current : a;
    flushSync(() => { setSearching(true); setSearchUp(overlay); setSearchAway(false); });
    const box = searchRef.current?.querySelector('input');
    box?.focus();
    box?.select();
    if (floats && panelWanted.current) void setPanel(false); // one thing over the page at a time, once the box has the focus
  };
  const closeSearch = () => {
    const a = document.activeElement as HTMLElement | null;
    const box = searchRef.current;
    const had = a === document.body || !!box?.contains(a);
    layers.current++;
    flushSync(() => setSearching(false));
    if (had) handBack(box, searchCame.current);
  };
  useEffect(() => { setSearchUp(false); }, [mode, narrow]);
  const openSwitcher = useRef(() => {});
  openSwitcher.current = () => {
    if (busyRef.current) return; // what finishes later would act under the box
    const from = document.activeElement as HTMLElement | null;
    const inText = !!from?.classList.contains('ProseMirror');
    const commands = listCommands().filter((c) => c.id !== 'switcher.open'
      && (!c.enabled || c.enabled())
      && (c.id !== 'editor.link' || inText)); // Link does nothing unless the cursor is in the text
    const row = find(live.current.tree, live.current.selectedId)?.node; // a missing item takes no command, as in the tree
    setSwitcher({ from, commands, row: row && row.kind !== 'missing' ? row.id : null });
  };
  const closeSwitcher = () => {
    const from = switcher?.from;
    flushSync(() => setSwitcher(null));
    handBack(null, from ?? null);
  };
  // A choice made while busy would be dropped half way, so the box stays.
  const switchTo = (id: string, place: Place | null) => {
    if (busyRef.current) return;
    closeSwitcher();
    openAt(id, place, ifUntouched(() => { // a failed save leaves what lies over the page as it was
      setDrawer(false);
      if (overlay) setSearchUp(false);
      if (floats && panelWanted.current) void setPanel(false);
    }));
  };
  const switchCommand = (id: string) => {
    if (busyRef.current) return;
    closeSwitcher();
    const row = ON_ROW.test(id) ? switcher?.row : null;
    if (row) { setSelectedId(row); live.current.selectedId = row; } // the one it named, whatever the focus did on its way back
    // These leave the cursor in the tree or in the new item's title, so that has to be on screen.
    if (/^project\.(rename|newDocument|newFolder)$/.test(id)) flushSync(() => { setMode('revise'); setSearchAway(true); setSearchUp(false); if (narrow) setDrawer(true); });
    else if (/^project\.new/.test(id)) flushSync(() => { setMode('revise'); setSearchUp(false); });
    // A floating panel would lie over the name box. Asked after the redraw: in a wide window Revise docks it.
    if (/^project\.(rename|new)/.test(id) && live.current.floats && panelWanted.current) void setPanel(false);
    run(id);
  };
  // A link, in the text or in the preview, shows its item here.
  const showItem = async (id: string) => {
    const from = live.current.openId;
    if (!((await editorRef.current?.flush()) ?? true) || live.current.openId !== from) return; // the save warning is showing, or the writer moved on
    setPreview(id);
    if (!panelWanted.current) await setPanel(true);
  };
  // The list shows at once, and again when the save has reached the index.
  const closePreview = useCallback(() => { setPreview(null); void editorRef.current?.flush(); }, []);
  const run = (id: string) => runCommand(id).catch((e) => setError(friendlyMessage(e)));

  // The tree is always replaced with what the core says, never patched locally.
  const refresh = useCallback(async () => {
    const next = await projectTree(pid);
    setTree(next);
    diskChanged();
    const { selectedId: sel, openId: open } = live.current;
    if (sel && !find(next, sel)) setSelectedId(null);
    if (open && !find(next, open)) {
      setOpenId(null);
      setDoc(null);
    } else if (open) setDoc(await readDocument(pid, open)); // titles may have changed
    setTrashCount(((await listProjectTrash(pid)) ?? []).length);
  }, [pid, diskChanged]);

  const onSaveState = useCallback((s: SaveState, e?: unknown) => {
    setSaveState(s);
    if (s === 'failed') setSaveError(t('editor.saveFailed', { reason: friendlyMessage(e) }));
    else if (s === 'saved') { setSaveError(null); quitAnyway.current = false; diskChanged(); }
  }, [diskChanged]);

  // False when the pending save failed: the open document stays so its text is never lost.
  // Every path that unmounts the editor goes through this, as late as possible.
  // The snapshot timer passes false: it must not commit a half-typed title.
  const leaveDocument = async (commitTitle = true) => {
    if (commitTitle) editorRef.current?.commitTitle();
    for (;;) {
      const seen = renaming.current; // before the wait: a title committed during it means another round
      await seen;
      if (!((await editorRef.current?.flush()) ?? true)) return false;
      // Saving a character's names can start a rename, and typing can land while one runs: take it in and go round again.
      // A failed rename has rolled its title back, so it is not sent again.
      if (commitTitle) editorRef.current?.commitTitle();
      if (renaming.current === seen && !editorRef.current?.dirty()) return true;
    }
  };

  // Outside `act`, which drops calls while busy: the blur that commits a title is often followed by a click that must land.
  const renameItem = (id: string, title: string) => {
    const before = renaming.current; // one at a time, so the newest job covers them all
    const job = (async () => {
      if (before) await before; // never rejects: a failed rename does not stop the next
      try {
        await renameNode(pid, id, title);
      } catch (e) {
        setRenameError(t('editor.renameFailed', { title, reason: friendlyMessage(e) }));
        titleLost.current = true;
        throw e;
      }
      setRenameError(null);
      titleLost.current = false;
      setDoc((d) => (d && live.current.openId === id ? { ...d, title } : d));
      try {
        setTree(await projectTree(pid));
        diskChanged();
      } catch (e) {
        setError(friendlyMessage(e));
      }
    })();
    renaming.current = job.catch(() => {});
    return job;
  };

  // One clock per open document. The saved document stays safe if a snapshot fails, so errors only show.
  useEffect(() => {
    if (!openId) { clockRef.current = null; return; }
    const clock: SnapshotClock = new SnapshotClock({
      onDue: () => void (async () => {
        try {
          if (!(await leaveDocument(false))) return; // the save warning is already showing
          await takeSnapshot(pid, openId, { kind: 'timer' });
          clock.snapshotTaken();
        } catch (e) {
          setError(friendlyMessage(e));
        }
      })(),
    });
    clockRef.current = clock;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, pid]);

  // Call after a successful flush, before leaving the open document. Never blocks leaving.
  // Returns false when the snapshot failed (the error is already showing).
  const closeSnapshot = useCallback(async () => {
    const clock = clockRef.current;
    const id = live.current.openId;
    if (!id || !clock?.editedSinceSnapshot) return true;
    try {
      await takeSnapshot(pid, id, { kind: 'close' });
      clock.snapshotTaken();
      return true;
    } catch (e) {
      setError(friendlyMessage(e));
      return false;
    }
  }, [pid]);
  const closeSnapshotRef = useRef(closeSnapshot);
  closeSnapshotRef.current = closeSnapshot;
  const backSnapshotFailed = useRef(false); // the second Back goes ahead; the document is already saved

  // False when the item on screen had to stay.
  const open = useCallback(async (id: string, focus?: 'title' | 'text', place?: Place | null) => {
    // Already open and editable: what is on screen is the newest there is, so never read an older copy over it.
    // A locked editor (a restore whose re-read failed) or a missing one is still reloaded.
    if (id === live.current.openId && editorRef.current && !editorRef.current.locked()) {
      setPreview(null);
      if (focus === 'text' && mayTake(chosen.current) && !(place && editorRef.current.select(place))) editorRef.current.focus();
      return true;
    }
    if (!(await leaveDocument())) {
      setSelectedId(live.current.openId);
      return false;
    }
    await closeSnapshot();
    const next = await readDocument(pid, id);
    if (!(await leaveDocument())) { setSelectedId(live.current.openId); return false; } // typed while loading
    editorRef.current?.lock(true); // saved for the last time: it takes no typing until the new one replaces it
    setSaveError(null);
    setSaveState('saved');
    setInfo(null);
    backSnapshotFailed.current = false;
    titleFocus.current = focus === 'title' && mayTake(chosen.current) ? id : null;
    jump.current = focus === 'text' ? { place } : null;
    setPreview(null);
    setDoc(next);
    setRev((r) => r + 1); // reopening the same document remounts a locked or stale editor
    setOpenId(id);
    noteOpened(pid, id).catch(() => {}); // only the order of suggestions depends on it
    live.current.openId = id; // a rename that ends before the next render must not retitle this item
    return true;
  }, [pid, closeSnapshot]);

  useEffect(() => {
    setMode('revise');
    void act(async () => {
      if (opened.firstDocument) await open(opened.firstDocument);
      setTrashCount(((await listProjectTrash(pid)) ?? []).length);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  useEffect(() => {
    if (view !== 'project') return;
    const offSink = setErrorSink((e) => setError(friendlyMessage(e)));
    const sel = () => find(live.current.tree, live.current.selectedId);
    const withSel = (fn: (f: Found) => Promise<void>) => () => act(async () => {
      const f = sel();
      if (f) await fn(f);
    });
    const create = (kind: 'doc' | 'folder') => () => act(async () => {
      const f = sel();
      const container = f ? (f.node.kind === 'folder' ? f.node : f.parent) : null;
      const title = t('project.untitled');
      let id: string;
      if (kind === 'doc') {
        const target = container ?? live.current.tree.find((n) => n.kind === 'folder');
        if (!target) return;
        id = await createDocument(pid, target.id, title);
      } else {
        id = await createFolder(pid, container?.id ?? null, title);
      }
      await refresh();
      setSelectedId(id);
      if (mayOpen()) setRenamingId(id); // its box takes the focus
    });
    const createItem = (kind: NewKind) => () => act(async () => {
      const { tree: nodes, selectedId: sel, openId: shown } = live.current;
      // A folder the writer selected wins; otherwise what counts is the open item, not a row the arrows passed over.
      const folder = targetFolder(nodes, find(nodes, sel)?.node.kind === 'folder' ? sel : shown ?? sel, kind);
      if (!folder || !(await leaveDocument())) return; // first, so nothing is made that could not then be opened
      const title = t(`untitled.${kind}`);
      const id = await makeItem(pid, folder, title, kind);
      await refresh();
      setSelectedId(id);
      setDrawer(false);
      await open(id, 'title');
    });
    const move = (by: number) => withSel(async (f) => {
      await reorderNode(pid, f.node.id, f.index + by);
      await refresh();
    });
    const can = (pred: (f: Found) => boolean) => () => {
      const f = sel();
      return !!f && pred(f);
    };
    const withDoc = (fn: (id: string) => Promise<void>) => () => act(async () => {
      const id = live.current.openId;
      if (!id || !(await leaveDocument())) return;
      setInfo(null);
      await fn(id);
    });
    const offs = [
      registerCommand({ id: 'switcher.open', label: 'switcher.label', shortcut: 'Ctrl+O', enabled: noDialog, run: () => openSwitcher.current() }),
      registerCommand({
        id: 'editor.toggleMode', label: 'command.toggleMode', shortcut: 'Ctrl+E',
        run: () => {
          refocus.current = document.activeElement?.closest('.editor-body, .side-panel, .search-side') ? document.activeElement : null; // never steal focus; panel or search may go
          editorRef.current?.commitTitle(); // Write mode hides the title
          setMode((m) => (m === 'write' ? 'revise' : 'write'));
        },
      }),
      registerCommand({
        id: 'panel.toggle', label: 'panel.name', shortcut: 'Ctrl+\\', code: 'Backslash', enabled: () => !!live.current.openId,
        run: () => togglePanel.current(),
      }),
      registerCommand({ id: 'search.open', label: 'search.label', shortcut: 'Ctrl+Shift+F', enabled: noDialog, run: () => openSearch.current() }),
      registerCommand({
        id: 'editor.link', label: 'command.link', shortcut: 'Ctrl+K', enabled: () => !!live.current.openId,
        run: () => editorRef.current?.link(),
      }),
      registerCommand({
        id: 'snapshot.save', label: 'snapshot.save', shortcut: 'Ctrl+Shift+S', enabled: () => !!live.current.openId,
        run: withDoc(async () => { if (mayOpen()) setNaming(true); }),
      }),
      registerCommand({
        id: 'snapshot.list', label: 'snapshot.list', enabled: () => !!live.current.openId,
        run: withDoc(async (id) => {
          const rows = (await listSnapshots(pid, id)) ?? [];
          if (mayOpen()) setListing(rows);
        }),
      }),
      registerCommand({ id: 'project.newDocument', label: 'command.newDocument', run: create('doc') }),
      registerCommand({ id: 'project.newFolder', label: 'command.newFolder', run: create('folder') }),
      registerCommand({ id: 'project.newNote', label: 'command.newNote', run: createItem('note') }),
      registerCommand({ id: 'project.newCharacter', label: 'command.newCharacter', run: createItem('character') }),
      registerCommand({ id: 'project.newPlace', label: 'command.newPlace', run: createItem('place') }),
      registerCommand({ id: 'project.newItem', label: 'command.newItem', run: createItem('item') }),
      registerCommand({
        id: 'project.rename', label: 'command.rename', enabled: can((f) => f.node.kind !== 'missing'),
        run: () => setRenamingId(live.current.selectedId),
      }),
      registerCommand({ id: 'project.moveUp', label: 'command.moveUp', enabled: can((f) => f.index > 0), run: move(-1) }),
      registerCommand({ id: 'project.moveDown', label: 'command.moveDown', enabled: can((f) => f.index < f.siblings.length - 1), run: move(1) }),
      registerCommand({
        id: 'project.moveToFolder', label: 'command.moveToFolder', enabled: can((f) => f.node.kind === 'document'),
        run: () => setMoving(live.current.selectedId),
      }),
      registerCommand({
        id: 'project.trash', label: 'command.trash', enabled: can(() => true),
        run: withSel(async (f) => {
          if (!(await leaveDocument())) return;
          const hasOpen = !!find([f.node], live.current.openId);
          const wasLocked = editorRef.current?.locked(); // by a restore that could not re-read: its old text must stay locked
          if (hasOpen) editorRef.current?.lock(true);
          try {
            await trashNode(pid, f.node.id);
          } catch (e) {
            if (hasOpen && !wasLocked) editorRef.current?.lock(false);
            throw e;
          }
          if (hasOpen) { // gone, even if the refresh fails: never leave it on screen, locked or not
            setOpenId(null);
            setDoc(null);
            live.current.openId = null;
          }
          await refresh();
        }),
      }),
      registerCommand({
        id: 'project.showTrash', label: 'command.showTrash',
        // The pane stays empty until the refresh on return re-reads the document, so a stale editor never exists.
        run: () => act(async () => {
          if (!(await leaveDocument())) return;
          editorRef.current?.lock(true); // until the redraw removes it
          titleFocus.current = null;
          setDoc(null);
          setSearching(false);
          setView('trash');
        }),
      }),
      registerCommand({
        id: 'nav.library', label: 'command.library',
        run: () => act(async () => {
          if (!(await leaveDocument()) || stopForLostTitle()) return;
          // Read-only from here, so nothing typed during the close is dropped by the unmount.
          const wasLocked = editorRef.current?.locked(); // as in project.trash
          editorRef.current?.lock(true);
          try {
            if (!backSnapshotFailed.current && !(await closeSnapshot())) {
              backSnapshotFailed.current = true;
              if (!wasLocked) editorRef.current?.lock(false);
              return;
            }
            await closeProject(pid);
          } catch (e) {
            if (!wasLocked) editorRef.current?.lock(false);
            throw e;
          }
          onBack();
        }),
      }),
    ];
    return () => {
      offs.forEach((off) => off());
      offSink();
    };
  }, [view, pid, act, refresh, onBack, closeSnapshot, open]);

  // One handler for the life of the screen; it reaches the editor and clock through refs.
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    const handleClose = async () => {
      let saved = false;
      await waiting.current; // a name entered while something loaded
      try { saved = await leaveDocument(); } catch { /* treated as a failed save */ }
      if (stopForLostTitle()) return; // its banner is showing; closing again quits
      if (!saved && !quitAnyway.current) {
        quitAnyway.current = true;
        setError(t('editor.closeBlocked'));
        return;
      }
      flushSync(() => setQuitting(true)); // before any wait, so nothing is typed after the last save check
      if (saved) {
        quitAnyway.current = false;
        await closeSnapshotRef.current(); // a failed snapshot only shows; the text is saved and the user asked to quit
      }
      try {
        await getCurrentWindow().destroy();
      } catch (e) {
        setQuitting(false);
        setError(friendlyMessage(e));
      }
    };
    void getCurrentWindow().onCloseRequested(async (event) => {
      event.preventDefault();
      if (closing.current) return;
      closing.current = true;
      try { await handleClose(); } finally { closing.current = false; }
    }).then((u) => { if (gone) u(); else off = u; });
    return () => { gone = true; off?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const was = refocus.current;
    if (!was) return;
    refocus.current = null;
    const a = document.activeElement as HTMLElement | null;
    if (onScreen(a) && a.closest('.side, .search-side')) return; // a layer that only changed its place keeps it
    if (mayTake(was)) editorRef.current?.focus();
  }, [mode]);

  const saveNamed = (name: string) => {
    setNaming(false);
    void act(async () => {
      const id = live.current.openId;
      if (!id || !(await leaveDocument())) return;
      await takeSnapshot(pid, id, { kind: 'named', name });
      clockRef.current?.snapshotTaken();
      setInfo(t('snapshot.saved'));
    });
  };

  // Flush, restore, re-read, then remount, so the old text can never be saved over the restored one.
  const restore = (snapshot: string) => {
    setListing(null);
    void act(async () => {
      const id = live.current.openId;
      if (!id || !(await leaveDocument())) return;
      const wasLocked = editorRef.current?.locked(); // as in project.trash
      editorRef.current?.lock(true);
      try {
        await restoreSnapshot(pid, id, snapshot);
      } catch (e) {
        if (!wasLocked) editorRef.current?.lock(false);
        throw e;
      }
      // If this read fails the editor stays locked: it still holds the pre-restore text. Reopening reloads it.
      const next = await readDocument(pid, id);
      titleFocus.current = null;
      setDoc(next);
      setRev((r) => r + 1);
      clockRef.current?.snapshotTaken();
      setSaveError(null);
      setSaveState('saved');
      diskChanged();
      setInfo(t('snapshot.restored'));
    });
  };

  const select = (id: string) => setSelectedId(id);
  const onAction = (action: TreeAction, id: string) => {
    const opens = action === 'open' && find(live.current.tree, id)?.node.kind === 'document';
    if (opens && busyRef.current) return; // `act` would drop it, and the highlight must stay on the item that opens
    setSelectedId(id);
    live.current.selectedId = id; // commands run before the next render
    if (action === 'open') {
      if (opens) { if (drawer) closeDrawer(); void act(async () => { await open(id); }); }
      return;
    }
    run(`project.${action}`);
  };
  // An item chosen beside the page, at a place in it. False when it cannot be taken up now; `opened` once it is up.
  const openAt = (id: string, place?: Place | null, opened?: () => void) => {
    if (busyRef.current) return false; // as in onAction
    setSelectedId(id);
    void act(async () => { if (await open(id, 'text', place)) opened?.(); });
    return true;
  };
  const beforeSearch = async () => {
    await renaming.current;
    await editorRef.current?.flush();
  };
  const links: LinkHost = {
    find: findItem,
    show: (id) => void showItem(id),
    openWeb: (address) => {
      // The scheme in lower case: the opener's list of allowed addresses minds the case.
      const href = cleanHref(address)?.replace(/^\w+/, (scheme) => scheme.toLowerCase());
      if (href) openUrl(href).catch((e) => setError(friendlyMessage(e)));
    },
    choices,
    load: () => loadEntries().catch((e) => setError(friendlyMessage(e))), // titles still work
    // Unlike createItem, it leaves the open item alone: the writer is in the middle of a sentence.
    create: async (kind, title) => {
      let id: string | null = null;
      await act(async () => {
        const folder = targetFolder(live.current.tree, live.current.openId, kind);
        if (!folder) return;
        id = await makeItem(pid, folder, title, kind); // made, even if the refresh below fails
        await refresh();
      });
      return id;
    },
  };
  const navHidden = mode === 'write' || searchShown || (narrow && !drawer);
  // Or a popover in a tree that is out of sight would take the next Escape.
  useEffect(() => { if (navHidden) { setWhere(false); setKindMenu(false); } }, [navHidden]);
  const escTaken = !!(where || moving || naming || listing || kindMenu || switcher);
  const onRename = (id: string, title: string | null) => {
    setRenamingId(null);
    // An action in hand would refuse it: wait, then look again, for the item may be the open one by then.
    if (busyRef.current) {
      waiting.current = waiting.current.then(async () => {
        while (busyRef.current) await running.current;
        await saveName(id, title);
      });
    } else void saveName(id, title);
  };
  const saveName = async (id: string, title: string | null) => {
    const f = find(live.current.tree, id);
    if (title === null || !title.trim() || !f || title === f.node.title) return;
    // The open item goes through its title field, so a title following the names sees this one on its way.
    const shown = editorRef.current;
    if (id === live.current.openId && shown && !shown.locked()) { shown.renameTitle(title); return; }
    await act(async () => {
      try {
        await renameNode(pid, id, title);
      } catch (e) {
        setError(t('editor.renameFailed', { title, reason: friendlyMessage(e) }));
        return;
      }
      await refresh();
    });
  };
  const moveTo = (folderId: string) => {
    const id = moving;
    setMoving(null);
    if (!id) return;
    void act(async () => {
      const target = find(live.current.tree, folderId);
      await moveDocument(pid, id, folderId, target?.node.children.length ?? 0);
      await refresh();
    });
  };

  const rowNode = switcher && find(tree, switcher.row)?.node;
  const rowTitle = rowNode ? rowNode.title || t('project.untitled') : null;

  if (view === 'trash') {
    return <ProjectTrash project={pid} name={opened.name} onBack={() => { setView('project'); void act(refresh); }} />;
  }

  const current = find(tree, moving);
  const write = mode === 'write';
  const status = t(STATUS[saveState]);
  const navEl = (
      <nav aria-label={narrow ? undefined : t('project.nav')} className="project-nav panel" hidden={searchShown}>
        <div className="project-head">
          <button type="button" className="back" onClick={() => run('nav.library')}>{t('project.back')}</button>
          <div className="project-title">
            <button
              type="button" ref={whereRef} className="project-name" aria-expanded={where} aria-haspopup="dialog"
              aria-label={t('project.whereLabel', { name: opened.name })} onClick={() => setWhere((w) => !w)}
            >{opened.name}</button>
            {opened.sync && <span role="img" className="sync-icon" aria-label={t('project.inSync', { sync: opened.sync })}><CloudIcon /></span>}
            <button type="button" className="btn-icon project-search" aria-label={t('search.label')} title={t('search.label')} onClick={() => run('search.open')}><SearchIcon /></button>
          </div>
          {where && (
            <div ref={popRef} role="dialog" aria-label={t('project.whereLabel', { name: opened.name })} className="menu path-pop">
              <p className="note">{t('project.saved', { path: opened.path })}{opened.sync && t('project.inside', { sync: opened.sync })}</p>
            </div>
          )}
        </div>
        <div className="project-add">
          <button type="button" className="btn" disabled={busy} onClick={() => run('project.newDocument')}><PlusIcon />{t('project.newDocument')}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => run('project.newNote')}><PlusIcon />{t('project.newNote')}</button>
          <div className="add-profile">
            <button
              type="button" ref={profileRef} className="btn" disabled={busy} aria-haspopup="menu" aria-expanded={kindMenu}
              onMouseDown={(e) => { if (kindMenu) e.stopPropagation(); }} // or the menu closes and this click reopens it
              onClick={() => setKindMenu((v) => !v)}
            ><PlusIcon />{t('project.newProfile')}<CaretDownIcon size={14} /></button>
            {kindMenu && (
              <ContextMenu
                onClose={closeKindMenu}
                initial={PROFILE_KINDS.indexOf(preselectedKind(tree, selectedId))}
                items={PROFILE_KINDS.map((k) => {
                  const { Icon, word } = itemLook('profile', k);
                  return { label: word, icon: <Icon />, onSelect: () => run(`project.new${k[0].toUpperCase()}${k.slice(1)}`) };
                })}
              />
            )}
          </div>
          <button type="button" className="btn" disabled={busy} onClick={() => run('project.newFolder')}><PlusIcon />{t('project.newFolder')}</button>
        </div>
        <div className="project-tree">
          <Tree nodes={tree} selectedId={selectedId} onSelect={select} onAction={onAction} renamingId={renamingId} onRename={onRename} hidden={navHidden} />
        </div>
        <div className="project-trash">
          <button type="button" className="trash-link" onClick={() => run('project.showTrash')}>
            <TrashIcon />{t('project.trashLink', { n: trashCount })}
          </button>
        </div>
      </nav>
  );
  return (
    <div className={write ? 'project project-write' : 'project'}>
      {searching && (
        <Drawer
          ref={searchRef} over={overlay} hidden={!searchShown} scrim={narrow && searchShown} role="search" label={t('search.label')}
          className={overlay ? 'search-side search-over' : 'search-side'} blocked={escTaken} onClose={closeSearch} back={(gone) => handBack(gone, searchCame.current)}
        >
          <SearchPane
            project={pid} find={findItem} current={selectedId} beforeSearch={beforeSearch} onClose={closeSearch}
            onTouch={() => { layers.current++; }}
            onOpen={(id, place) => { // a failed save keeps it up
              openAt(id, place, ifUntouched(() => { if (overlay) { setSearchUp(false); setDrawer(false); } }));
            }}
          />
        </Drawer>
      )}
      {/* Kept while out of sight, so its folds and scroll are not lost. */}
      <Drawer
        ref={drawerRef} over={narrow && !write} hidden={navHidden} scrim={narrow && !write && drawer} label={t('project.nav')}
        className={narrow && !write ? 'project-drawer' : 'project-side'} blocked={escTaken} onClose={closeDrawer}
        back={searchShown ? undefined : (gone) => handBack(gone, document.querySelector('[data-tree-button]'))} // search in its place takes the focus itself
      >
        {navEl}
      </Drawer>
      <main className="project-main desk">
        <div className="slim-bar" role="toolbar" aria-label={t('editor.toolbar')}>
          {narrow && !write && (
            <button type="button" ref={drawerBtn} data-tree-button="" className="btn-icon" aria-label={t('project.showTree')} title={t('project.showTree')} aria-expanded={drawer} onClick={toggleDrawer}><MenuIcon /></button>
          )}
          {write ? (
            <>
              <span>{doc?.title}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : (
            <div role="group" aria-label={t('editor.mode')} className="mode-group">
              <button type="button" aria-pressed={false} title={t('editor.toWrite')} onClick={() => setMode('write')}>{t('editor.write')}</button>
              <button type="button" aria-pressed={true} onClick={() => setMode('revise')}>{t('editor.revise')}</button>
            </div>
          )}
          <span>{wordsLabel(words)}</span>
          <span role="status">{status}</span>
          {write ? (
            <button type="button" className="back slim-end" onClick={() => setMode('revise')}>{t('editor.toRevise')}</button>
          ) : (
            <span className="slim-end">
              <button type="button" className="btn-icon" aria-label={t('snapshot.save')} title={t('snapshot.save')} disabled={!openId} onClick={() => run('snapshot.save')}><CameraIcon /></button>
              <button type="button" className="btn-icon" aria-label={t('snapshot.list')} title={t('snapshot.list')} disabled={!openId} onClick={() => run('snapshot.list')}><ClockIcon /></button>
              {narrow && <button type="button" className="btn-icon" aria-label={t('search.label')} title={t('search.label')} onClick={() => run('search.open')}><SearchIcon /></button>}
              <button type="button" ref={panelBtn} className="btn-icon" aria-label={t('panel.name')} title={t('panel.name')} aria-expanded={panelShown && !!openId} disabled={!openId} onClick={() => run('panel.toggle')}><SidebarIcon /></button>
            </span>
          )}
        </div>
        <div hidden={write}><Notice report={opened.report} /></div>
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        {saveError && <ErrorBanner message={saveError} onDismiss={() => setSaveError(null)} />}
        {renameError && <ErrorBanner message={renameError} onDismiss={() => { setRenameError(null); titleLost.current = false; }} />}
        {info && <p className="note" aria-live="polite">{info}</p>}
        <div className="project-scroll">
          {!doc && openId && !busy && ( // the re-read after the Trash view failed or was skipped
            <p className="note">
              {t('project.notShowing')}{' '}
              <button type="button" className="btn" onClick={() => void act(async () => { await open(openId); })}>{t('project.showAgain')}</button>
            </p>
          )}
          {doc && openId && (
            <Editor key={`${openId}:${rev}`} ref={editorRef} project={pid} id={openId} doc={doc} links={links}
              onRename={(title) => renameItem(openId, title)} focusTitle={titleFocus.current === openId} closing={quitting}
              onState={onSaveState} onEdited={() => { clockRef.current?.edited(); setInfo(null); }} onWords={setWords}
              onReady={(ed) => {
                // StrictMode (development only) mounts twice and detaches this text, so a jump shows no selection there; a built app is fine.
                const to = jump.current;
                const first = focusFirst.current;
                jump.current = null;
                focusFirst.current = false;
                if (to) { // the writer asked to go there; without a place, or when it is gone, to the start
                  // Gone elsewhere while it loaded: the text waits, without the focus.
                  const take = mayTake(chosen.current);
                  if (take && to.place && editorRef.current?.select(to.place)) return;
                  ed.view.dom.closest('.project-scroll')!.scrollTop = 0; // still where the last item was
                  if (take) ed.view.focus();
                  return;
                }
                if (!first || !mayTake()) return; // never steal focus the user already moved
                cursorAtEnd(ed); // carry on writing
                ed.view.focus(); // now, not a frame later, when the user may have moved on
              }} />
          )}
        </div>
      </main>
      {panelShown && openId && (
        <Drawer
          ref={panelRef} over={floats} scrim={floats && (narrow || !write)} role="complementary" label={t('panel.name')}
          className={floats ? 'side side-over' : 'side'} blocked={escTaken} onClose={() => void setPanel(false)}
          back={(gone) => handBack(gone, floats ? cameFrom.current : null, panelBtn.current)}
        >
          <SidePanel
            project={pid} itemId={openId} itemType={doc?.itemType} preview={preview} version={version} find={findItem}
            onOpen={(id, place) => {
              // A failed save or read leaves the panel as it was.
              openAt(id, place, ifUntouched(() => { if (floats) void setPanel(false); }));
            }}
            onPreview={(id) => void showItem(id)} onBack={closePreview} onClose={() => void setPanel(false)} openWeb={links.openWeb}
          />
        </Drawer>
      )}
      {switcher && (
        <QuickSwitcher
          commands={switcher.commands.flatMap((c) => (!ON_ROW.test(c.id) ? [c] : rowTitle === null ? [] : [{ ...c, on: rowTitle }]))}
          items={items} entries={entries} recent={recent} openId={openId}
          load={async () => { await beforeSearch().catch(() => {}); await links.load(); }} // a failed save shows its own banner
          onPick={switchTo} onCommand={switchCommand} onClose={closeSwitcher}
        />
      )}
      {naming && <NameSnapshotDialog onSave={saveNamed} onCancel={() => setNaming(false)} />}
      {listing && <SnapshotList rows={listing} onRestore={restore} onClose={() => setListing(null)} />}
      {moving && current && (
        <MoveDialog folders={foldersOf(tree)} currentId={current.parent?.id ?? null} onPick={moveTo} onCancel={() => setMoving(null)} />
      )}
    </div>
  );
}
