// SPDX-License-Identifier: MPL-2.0
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { t } from '../i18n/en';

// Shows a protected block read-only. The text is a React text child, so HTML in it is shown literally.
export function RawBlockView({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper className="raw-block" contentEditable={false} data-raw-block="">
      <p className="raw-block-label">{t('editor.raw')}</p>
      <pre className="raw-block-text">{node.attrs.markdown as string}</pre>
    </NodeViewWrapper>
  );
}
