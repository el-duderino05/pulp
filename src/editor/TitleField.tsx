// SPDX-License-Identifier: MPL-2.0
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { t } from '../i18n/en';

export type TitleHandle = { commit(): void };

type Props = {
  title: string;
  onCommit: (title: string) => Promise<void>; // rejects when the item keeps its old name
  focusOnMount?: boolean;
  onEnter?: () => void;
  readOnly?: boolean;
};

// The sheet's title, one line. Enter and blur commit; Escape and a blank title restore.
const TitleField = forwardRef<TitleHandle, Props>(function TitleField({ title, onCommit, focusOnMount, onEnter, readOnly }, ref) {
  const [draft, setDraft] = useState(title);
  const input = useRef<HTMLInputElement>(null);
  const typed = useRef(title);
  // What the item is called, or is about to be: the `title` prop lags behind a commit, so compare against this.
  const sent = useRef(title);
  const show = (v: string) => { typed.current = v; setDraft(v); };

  useEffect(() => {
    if (title === sent.current) return;
    if (typed.current === sent.current) show(title); // renamed elsewhere; never over unsent typing
    sent.current = title;
  }, [title]);

  // Once only. Task 7 moves a character's first focus to its First name field: Project then leaves this off for characters.
  useEffect(() => {
    if (!focusOnMount) return;
    input.current?.focus();
    input.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = () => {
    const next = typed.current;
    const before = sent.current;
    if (next === before) return;
    if (!next.trim()) { show(before); return; }
    sent.current = next;
    onCommit(next).catch(() => { // the caller shows the error
      if (sent.current !== next) return;
      sent.current = before;
      show(before);
    });
  };
  useImperativeHandle(ref, () => ({ commit }));

  return (
    <input
      ref={input}
      className="title-field"
      aria-label={t('editor.title')}
      value={draft}
      readOnly={readOnly}
      onChange={(e) => show(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault(); // or the newline lands in the body that takes focus
          commit();
          onEnter?.();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          show(sent.current);
        }
      }}
    />
  );
});

export default TitleField;
