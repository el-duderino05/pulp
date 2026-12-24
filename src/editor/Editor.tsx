// SPDX-License-Identifier: MPL-2.0
import type { Editor as TiptapEditor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { saveDocument, type DocumentView } from '../app/core';
import { itemLook } from '../components/itemLook';
import { normalizeDoc, parseBody, serializeBody } from '../markdown';
import { Autosaver, type SaveState } from './autosave';
import { pulpExtensions } from './extensions';
import FormatBar from './FormatBar';
import TitleField, { type TitleHandle } from './TitleField';
import { countWords } from './words';

export type EditorHandle = { flush(): Promise<boolean>; commitTitle(): void; focus(): void; dirty(): boolean; lock(locked: boolean): void; locked(): boolean };

type Props = {
  project: string;
  id: string;
  doc: DocumentView;
  onState: (s: SaveState, error?: unknown) => void;
  onEdited: () => void;
  onWords: (n: number) => void; // debounced, at most every 500 ms
  onReady?: (e: TiptapEditor) => void;
  onRename: (title: string) => Promise<void>;
  focusTitle?: boolean; // a note or profile just made
};

const attributes = (title: string) => ({ role: 'textbox', 'aria-multiline': 'true', 'aria-label': title });

// One editor per document: the parent keys this component by document id.
const Editor = forwardRef<EditorHandle, Props>(function Editor({ project, id, doc, onState, onEdited, onWords, onReady, onRename, focusTitle }, ref) {
  const titleRef = useRef<TitleHandle>(null);
  const [locked, setLocked] = useState(false);
  const saver = useRef<Autosaver | null>(null);
  const wordTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cb = useRef({ onState, onEdited, onWords });
  cb.current = { onState, onEdited, onWords };
  const itemType = useRef(doc.itemType ?? 'document');
  itemType.current = doc.itemType ?? 'document'; // read by the shortcuts, which are set up once

  const editor = useEditor({
    extensions: pulpExtensions(() => itemType.current),
    content: parseBody(doc.body),
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: { attributes: attributes(doc.title) },
    // Only a real edit counts; loading the content emits no update.
    onUpdate: ({ editor: ed, transaction }) => {
      if (!transaction.docChanged) return;
      saver.current?.edited();
      cb.current.onEdited();
      clearTimeout(wordTimer.current);
      wordTimer.current = setTimeout(() => cb.current.onWords(countWords(ed.getJSON() as never)), 500);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const s = new Autosaver({
      save: (body) => saveDocument(project, id, body),
      serialize: () => serializeBody(normalizeDoc(editor.getJSON() as never)),
      onState: (st, e) => cb.current.onState(st, e),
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
    flush: async () => (await saver.current?.flush()) ?? true,
    commitTitle: () => titleRef.current?.commit(),
    focus: () => { editor?.commands.focus(); },
    dirty: () => saver.current?.dirty ?? false,
    lock: (on) => { setLocked(on); editor?.setEditable(!on); },
    locked: () => !editor?.isEditable,
  }), [editor]);

  const toBody = () => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setSelection(Selection.atStart(editor.state.doc)));
    editor.view.focus(); // now: commands.focus() waits a frame
  };
  const { Icon, word } = itemLook(doc.itemType, doc.profileKind);

  return (
    <article className="sheet">
      {word && <p className="kind-line"><Icon />{word}</p>}
      <h1>
        <TitleField ref={titleRef} title={doc.title} onCommit={onRename} onEnter={toBody} focusOnMount={focusTitle} readOnly={locked} />
      </h1>
      <EditorContent editor={editor} className="editor-body" />
      {editor && <FormatBar editor={editor} itemType={itemType.current} />}
    </article>
  );
});

export default Editor;
