// SPDX-License-Identifier: MPL-2.0
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { endsAccent } from '../app/platform';
import { t } from '../i18n/en';

export type TitleHandle = {
  commit(): void;
  rename(title: string): void; // from the tree
  /** A title of the app's choosing, given what the item is called or is about to be. Never over unsent typing. */
  // Resolves false when it could not be set: unsent typing, or a failed rename.
  follow(pick: (current: string) => string | null): Promise<boolean>;
};

type Props = {
  title: string;
  onCommit: (title: string) => Promise<void>; // rejects when the item keeps its old name
  focusOnMount?: boolean;
  onEnter?: () => void;
  readOnly?: boolean;
};

// The sheet's title: a one-line value that wraps on screen. Enter and blur commit; Escape and a blank title restore.
const TitleField = forwardRef<TitleHandle, Props>(function TitleField({ title, onCommit, focusOnMount, onEnter, readOnly }, ref) {
  const [draft, setDraft] = useState(title);
  const input = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(title);
  // What the item is called, or is about to be: the `title` prop lags behind a commit, so compare against this.
  const sent = useRef(title);
  const show = (v: string) => { typed.current = v; setDraft(v); };
  const real = useRef(title); // the last confirmed title, where a failed rename goes back to
  real.current = title;
  const pending = useRef(0);
  const latest = useRef(0);

  useEffect(() => {
    if (pending.current || title === sent.current) return; // a newer commit outranks an older one landing
    if (typed.current === sent.current) show(title); // renamed elsewhere; never over unsent typing
    sent.current = title;
  }, [title]);

  // Once only.
  useEffect(() => {
    if (!focusOnMount) return;
    input.current?.focus();
    input.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = async () => { // false when the rename fails
    const next = typed.current;
    const before = sent.current;
    if (next === before) return true;
    if (!next.trim()) { show(before); return true; }
    sent.current = next;
    const mine = ++latest.current;
    pending.current++;
    return onCommit(next).then(
      () => { pending.current--; return true; },
      () => { // the caller shows the error
        pending.current--;
        if (mine !== latest.current) return false; // a newer commit is on its way
        sent.current = real.current;
        if (typed.current === next) show(real.current); // never over newer typing
        return false;
      },
    );
  };
  const rename = (next: string) => { show(next); return commit(); };
  useImperativeHandle(ref, () => ({
    commit,
    rename,
    follow: (pick) => {
      if (typed.current !== sent.current) return Promise.resolve(false);
      const next = pick(sent.current);
      return next === null ? Promise.resolve(true) : rename(next);
    },
  }));

  return (
    // The wrapper's hidden copy of the text gives the textarea its height: it follows the text and the width in any webview.
    <span className="title-grow" data-value={draft}>
      <textarea
        ref={input}
        rows={1}
        className="title-field"
        aria-label={t('editor.title')}
        value={draft}
        readOnly={readOnly}
        onChange={(e) => {
          const el = e.target;
          const line = el.value.replace(/[\r\n]+/g, ' ');
          if (line !== el.value) { // a pasted line break; keep the caret where the paste ended
            const at = el.selectionStart - (el.value.length - line.length);
            el.value = line;
            el.setSelectionRange(at, at);
          }
          show(line);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (endsAccent(e.nativeEvent)) return;
          if (e.key === 'Enter') {
            e.preventDefault(); // no newline here, nor in the body that takes focus
            commit();
            onEnter?.();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            show(sent.current);
          }
        }}
      />
    </span>
  );
});

export default TitleField;
