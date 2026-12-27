// SPDX-License-Identifier: MPL-2.0
import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { readDocument, type DocumentView } from '../app/core';
import { ArrowUpRightIcon, EyeIcon, WarningIcon } from '../components/Icons';
import { itemLook } from '../components/itemLook';
import { pulpExtensions } from '../editor/extensions';
import { follow, linksChanged, PulpLinks, type LinkFollower } from '../editor/links';
import { FactsList } from '../editor/ProfileFacts';
import { t } from '../i18n/en';
import { cleanHref, parseBody } from '../markdown';
import { useLoaded } from './useLoaded';

/** The text as the sheet shows it. It has no saver, so nothing here can ever be written. */
function Body({ doc, host }: { doc: DocumentView; host: LinkFollower }) {
  const latest = useRef(host);
  latest.current = host;
  const content = useMemo(() => parseBody(doc.body), [doc.body]); // not again with every letter typed beside it
  const editor = useEditor({
    editable: false,
    extensions: [...pulpExtensions(() => doc.itemType ?? 'document'), PulpLinks(() => latest.current)],
    content,
    editorProps: { attributes: { role: 'document', 'aria-label': doc.title } }, // TipTap would say textbox
  }, [doc.body]);
  useEffect(() => { if (editor) linksChanged(editor.view); }, [editor, host.find]);
  // The text's own guard has already kept the web view from following the link.
  const click = (e: MouseEvent) => {
    const href = cleanHref((e.target as Element).closest('a')?.getAttribute('href') ?? '');
    if (href !== null) follow({ href }, host);
  };
  return <div onClick={click}><EditorContent editor={editor} className="preview-body" /></div>;
}

type Props = { project: string; id: string; version: number; host: LinkFollower; onOpen: () => void };

/** An item to look at beside the text, without leaving it. */
export default function ItemPreview({ project, id, version, host, onOpen }: Props) {
  const got = useLoaded(readDocument, project, id, version);
  const doc = got?.data;
  const { Icon, word } = itemLook(doc?.itemType, doc?.profileKind);
  const facts = doc?.itemType === 'profile' ? doc.facts : undefined;
  return (
    <>
      <p className="sr-only" aria-live="polite">{doc && t('panel.count', { name: t('panel.preview'), n: doc.title })}</p>
      {got?.error && <p role="alert" className="panel-error"><WarningIcon />{got.error}</p>}
      {doc && (
        <>
          <article className="preview sheet">
            <p className="kind-line"><Icon />{word || t('project.newDocument')}</p>
            <h2 className="preview-title">{doc.title}</h2>
            {facts && <FactsList names={facts.names} fields={facts.fields.filter((f) => f.value.trim())} />}
            <Body doc={doc} host={host} />
          </article>
          <div className="preview-foot">
            <span><EyeIcon />{t('panel.preview')}</span>
            <button type="button" className="btn" onClick={onOpen}><ArrowUpRightIcon />{t('panel.open')}</button>
          </div>
        </>
      )}
    </>
  );
}
