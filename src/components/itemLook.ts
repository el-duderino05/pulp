// SPDX-License-Identifier: MPL-2.0
import type { ItemType } from '../app/core';
import { t } from '../i18n/en';
import { CubeIcon, DocumentIcon, MapPinIcon, NoteIcon, UserIcon } from './Icons';

// The type icon and word for an item, shared by the tree and the sheet. An unknown profile kind (from a later version) stays a profile.
export function itemLook(itemType?: ItemType, profileKind?: string) {
  if (itemType === 'note') return { Icon: NoteIcon, word: t('note.kind') };
  if (itemType !== 'profile') return { Icon: DocumentIcon, word: '' };
  if (profileKind === 'character') return { Icon: UserIcon, word: t('profile.kind.character') };
  if (profileKind === 'place') return { Icon: MapPinIcon, word: t('profile.kind.place') };
  if (profileKind === 'item') return { Icon: CubeIcon, word: t('profile.kind.item') };
  return { Icon: UserIcon, word: t('project.newProfile') };
}
