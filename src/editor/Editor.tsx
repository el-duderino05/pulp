// SPDX-License-Identifier: MPL-2.0
import type { Editor as TiptapEditor } from '@tiptap/core';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { saveDocument, type DocumentView, type Place } from '../app/core';
import { itemLook } from '../components/itemLook';
import ContextMenu from '../components/ContextMenu';
import { ArrowDownIcon, ArrowUpIcon, PencilIcon, PlusIcon, TrashIcon } from '../components/Icons';
import UndoNotice from '../components/UndoNotice';
import { t } from '../i18n/en';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import { Autosaver, type SaveState } from './autosave';
import { pulpExtensions } from './extensions';
import { findPlace } from './findPlace';
import FormatBar from './FormatBar';
import LinkCard from './LinkCard';
import LinkPicker from './LinkPicker.tsx'; // with its extension: linkPicker.ts has the same name where case doesn't count
import { LinkPickerKeys, openBox, stopLinking } from './linkPicker';
import { closeCard, linksChanged, openCard, PulpLinks, type LinkHost } from './links';
import ProfileFacts, { type FactsHandle } from './ProfileFacts';
import { nextTitle } from './profileTitle';
import { ProfileSections, pruneEmptySections, sectionRanges } from './sections';
import TitleField, { type TitleHandle } from './TitleField';
import { countWords } from './words';

export type EditorHandle = {
  flush(): Promise<boolean>; commitTitle(): void; renameTitle(title: string): void;
  focus(): void; focusNow(): void; dirty(): boolean; lock(locked: boolean): void; locked(): boolean;
  select(place: Place): boolean; // and moves the focus to the text; false when the place is no longer there
  link(): void; // Ctrl+K
  linksChanged(): void; // items came or went, so other links may be broken now
};

// Body and facts save on their own; the screen hears about whichever is worse off.
const RANK: Record<SaveState, number> = { saved: 0, unsaved: 1, saving: 2, failed: 3 };
type Saver = 'body' | 'facts';

type Props = {
  project: string;
  id: string;
  doc: DocumentView;
  links: LinkHost;
  onState: (s: SaveState, error?: unknown) => void;
  onEdited: () => void;
  onWords: (n: number) => void; // debounced, at most every 500 ms
  onReady?: (e: TiptapEditor) => void;
  onRename: (title: string) => Promise<void>;
  focusTitle?: boolean; // a note or profile just made
  closing?: boolean; // the window is going: read-only whatever `lock` says, even for an item drawn meanwhile
};

const attributes = (title: string) => ({ role: 'textbox', 'aria-multiline': 'true', 'aria-label': title });

// One editor per document: the parent keys this component by document id.
const Editor = forwardRef<EditorHandle, Props>(function Editor({ project, id, doc, links, onState, onEdited, onWords, onReady, onRename, focusTitle, closing = false }, ref) {
  const titleRef = useRef<TitleHandle>(null);
  const [held, setHeld] = useState(false); // by `lock`
  const locked = held || closing;
  const saver = useRef<Autosaver | null>(null);
  const wordTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cb = useRef({ onState, onEdited, onWords });
  cb.current = { onState, onEdited, onWords };
  const host = useRef(links);
  host.current = links;
  const factsRef = useRef<FactsHandle>(null);
  const [removal, setRemoval] = useState<{ n: number; message: string; undo: () => void } | null>(null);
  const removals = useRef(0);
  const sheet = useRef<HTMLElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const profile = doc.itemType === 'profile';
  // The open section menu. `doc` is the text it was opened on: its index means nothing in any other.
  const [menu, setMenu] = useState<{ index: number; top: number; right: number; doc: unknown } | null>(null);
  const openMenu = useRef<(index: number, rect: DOMRect) => void>(() => {});
  const states = useRef<Record<Saver, { s: SaveState; e?: unknown }>>({ body: { s: 'saved' }, facts: { s: 'saved' } });
  const worst = (): Saver => (RANK[states.current.facts.s] > RANK[states.current.body.s] ? 'facts' : 'body');
  const report = (who: Saver, s: SaveState, e?: unknown) => {
    const before = states.current[worst()].s;
    states.current[who] = { s, e };
    const now = states.current[worst()];
    // The other one's news must not bring back a dismissed failure.
    if (worst() === who || now.s !== before) cb.current.onState(now.s, now.e);
  };
  const edited = () => { setRemoval(null); cb.current.onEdited(); };
  const itemType = useRef(doc.itemType ?? 'document');
  itemType.current = doc.itemType ?? 'document'; // read by the shortcuts, which are set up once

  const editor = useEditor({
    extensions: [
      ...pulpExtensions(() => itemType.current),
      PulpLinks(() => host.current),
      LinkPickerKeys(() => host.current),
      ...(profile ? [ProfileSections.configure({ onSectionMenu: (i, rect) => openMenu.current(i, rect) })] : []),
    ],
    content: parseBody(doc.body),
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: { attributes: attributes(doc.title) },
    // Only a real edit counts; loading the content emits no update.
    onUpdate: ({ editor: ed, transaction }) => {
      if (!transaction.docChanged) return;
      saver.current?.edited();
      setMenu(null);
      edited();
      clearTimeout(wordTimer.current);
      wordTimer.current = setTimeout(() => cb.current.onWords(countWords(ed.getJSON() as never)), 500);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const s = new Autosaver({
      save: (body) => saveDocument(project, id, body),
      serialize: () => {
        const body = normalizeDoc(editor.getJSON() as never);
        return serializeBody(profile ? pruneEmptySections(body) : body);
      },
      onState: (st, e) => report('body', st, e),
    });
    saver.current = s;
    onReady?.(editor);
    cb.current.onWords(countWords(editor.getJSON() as never)); // once on open
    return () => {
      clearTimeout(wordTimer.current);
      s.dispose();
      saver.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, project, id]);

  useEffect(() => {
    editor?.setOptions({ editorProps: { attributes: attributes(doc.title) } });
  }, [editor, doc.title]);

  useImperativeHandle(ref, () => ({
    flush: async () => { // both are tried, even when the first fails
      const facts = (await factsRef.current?.flush()) ?? true;
      const body = (await saver.current?.flush()) ?? true;
      return facts && body;
    },
    commitTitle: () => { titleRef.current?.commit(); factsRef.current?.commitDraft(); },
    renameTitle: (title) => titleRef.current?.rename(title),
    focus: () => { editor?.view.focus(); editor?.commands.scrollIntoView(); }, // at once: commands.focus() waits a frame, and takes it from a layer opened since
    focusNow: () => { if (editor && !editor.isDestroyed) editor.view.focus(); }, // with the selection, without scrolling to it
    select: (place) => {
      if (!editor) return false;
      const { view } = editor;
      const to = findPlace(view.state.doc, place);
      view.focus(); // first: the text scrolls to its selection only when it has the focus
      if (to) {
        const at = to instanceof NodeSelection ? view.nodeDOM(to.from) : view.domAtPos(to.from).node;
        (at instanceof Element ? at : at?.parentElement)?.scrollIntoView?.({ block: 'center' }); // with some text around it
        view.dispatch(view.state.tr.setSelection(to).scrollIntoView()); // a long paragraph may still have it out of sight
      }
      return !!to;
    },
    dirty: () => (saver.current?.dirty ?? false) || (factsRef.current?.dirty() ?? false),
    lock: (on) => {
      flushSync(() => { setHeld(on); setMenu(null); }); // now: nothing may take typing until the next redraw
    },
    // Only from the text: elsewhere its cursor is not what the writer means.
    link: () => { if (editor?.view.hasFocus() && !openCard(editor.view)) openBox(editor.view); },
    linksChanged: () => { if (editor) linksChanged(editor.view); },
    locked: () => held, // not `closing`: what is on screen is still the newest text
  }), [editor, held]);

  // Before the browser paints, and inside the flushSync of whoever locks.
  useLayoutEffect(() => {
    if (!editor || editor.isEditable !== locked) return;
    editor.setEditable(!locked);
    if (!locked) return;
    closeCard(editor.view); // or it would come back, and take the focus, when the lock ends
    stopLinking(editor.view);
  }, [editor, locked]);

  const toBody = () => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setSelection(Selection.atStart(editor.state.doc)));
    editor.view.focus(); // now: commands.focus() waits a frame
  };
  openMenu.current = (index, rect) => {
    const box = wrap.current!.getBoundingClientRect();
    setMenu({ index, top: rect.bottom - box.top, right: Math.max(0, box.right - rect.right), doc: editor!.state.doc });
  };
  const sectionButton = (i: number) => editor?.view.dom.querySelectorAll<HTMLElement>('.section-menu')[i];
  const menuAnchor = useRef<HTMLDivElement>(null);
  const menuIndex = useRef(0);
  menuIndex.current = menu?.index ?? menuIndex.current;
  // Stable: ContextMenu moves focus to its first item again whenever this changes.
  const closeMenu = useCallback(() => {
    // Escape, or a choice: focus goes back to the "…". A choice may then move it on.
    if (menuAnchor.current?.contains(document.activeElement)) sectionButton(menuIndex.current)?.focus({ preventScroll: true });
    setMenu(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  const menuItems = () => {
    if (!editor || !menu) return [];
    const i = menu.index;
    const run = (action: () => void) => () => { if (editor.state.doc === menu.doc) action(); };
    const move = (by: -1 | 1) => run(() => {
      editor.commands.moveSection(i, by);
      sectionButton(i + by)?.focus();
    });
    const rename = run(() => {
      const { from } = sectionRanges(editor.state.doc)[i];
      const end = from + editor.state.doc.nodeAt(from)!.nodeSize - 1;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from + 1, end)).scrollIntoView());
      editor.view.focus();
    });
    const remove = run(() => {
      editor.commands.removeSection(i); // first: the edit it makes closes any notice
      editor.view.focus(); // so Ctrl+Z is the editor's
      setRemoval({ n: ++removals.current, message: t('profile.sectionRemoved'), undo: () => { editor.view.focus(); editor.commands.undo(); } });
    });
    return [
      { label: t('profile.renameSection'), icon: <PencilIcon />, onSelect: rename },
      { label: t('profile.sectionUp'), icon: <ArrowUpIcon />, hint: t('profile.sectionUpKey'), disabled: i === 0, onSelect: move(-1) },
      { label: t('profile.sectionDown'), icon: <ArrowDownIcon />, hint: t('profile.sectionDownKey'), disabled: i === sectionRanges(editor.state.doc).length - 1, onSelect: move(1) },
      { label: t('profile.removeSection'), icon: <TrashIcon />, onSelect: remove },
    ];
  };
  const { Icon, word } = itemLook(doc.itemType, doc.profileKind);
  const facts = doc.itemType === 'profile' ? doc.facts : undefined;
  // A new character starts at First name; anything else, or one whose facts are read-only, at the title.
  const nameFirst = !!focusTitle && doc.profileKind === 'character' && !!facts?.editable;

  return (
    <article className="sheet" ref={sheet}>
      {word && <p className="kind-line"><Icon />{word}</p>}
      <h1>
        <TitleField ref={titleRef} title={doc.title} onCommit={onRename} onEnter={toBody} focusOnMount={focusTitle && !nameFirst} readOnly={locked} />
      </h1>
      {facts && (
        <ProfileFacts
          ref={factsRef} project={project} id={id} kind={doc.profileKind} facts={facts} locked={locked} focusFirstName={nameFirst}
          onState={(st, e) => report('facts', st, e)} onEdited={edited}
          onNames={(before, after) => titleRef.current?.follow((current) => nextTitle(current, before, after, t('untitled.character')))}
          onRemoved={(undo) => setRemoval({ n: ++removals.current, message: t('profile.fieldRemoved'), undo })}
        />
      )}
      <div ref={wrap} className={profile ? 'editor-wrap profile-body' : 'editor-wrap'}>
        <EditorContent editor={editor} className="editor-body" />
        {menu && !locked && (
          <div ref={menuAnchor} className="section-anchor" style={{ top: menu.top, right: menu.right }}>
            <ContextMenu items={menuItems()} onClose={closeMenu} />
          </div>
        )}
      </div>
      {profile && editor && (
        <button type="button" className="back add-section" disabled={locked} onClick={() => { editor.commands.addSection(t('profile.newSection')); editor.view.focus(); }}>
          <PlusIcon />{t('profile.addSection')}
        </button>
      )}
      {editor && <FormatBar editor={editor} itemType={itemType.current} />}
      {editor && !locked && <LinkCard editor={editor} host={links} />}
      {editor && !locked && <LinkPicker editor={editor} host={links} />}
      {removal && !locked && createPortal(
        <UndoNotice key={removal.n} message={removal.message} onUndo={removal.undo} onClose={() => setRemoval(null)} />,
        sheet.current?.closest('.project-main') ?? document.body, // the bottom of the sheet area, not of the sheet
      )}
    </article>
  );
});

export default Editor;
