// SPDX-License-Identifier: MPL-2.0
import { t } from '../i18n/en';
import { WarningIcon, XIcon } from './Icons';

export default function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div className="banner-error">
      <WarningIcon />
      <span role="alert" className="banner-text">{message}</span>
      <button type="button" className="btn-icon" aria-label={t('notice.dismiss')} onClick={onDismiss}><XIcon /></button>
    </div>
  );
}
