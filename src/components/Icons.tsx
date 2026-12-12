// SPDX-License-Identifier: MPL-2.0
import {
  Books, Camera, ClockCounterClockwise, Cloud, FileText, Folder, Info, ListBullets, Lock, Plus,
  SidebarSimple, Trash, WarningCircle, X,
  type Icon,
} from '@phosphor-icons/react';

type P = { size?: number; color?: string };

const make = (Glyph: Icon, defaultColor = 'currentColor') =>
  ({ size = 18, color = defaultColor }: P) => <Glyph size={size} color={color} weight="light" aria-hidden="true" />;

export const FolderIcon = make(Folder, 'var(--accent)');
export const DocumentIcon = make(FileText, 'var(--muted)');
export const LockIcon = make(Lock, 'var(--muted)');
export const TrashIcon = make(Trash);
export const PlusIcon = make(Plus);
export const WarningIcon = make(WarningCircle);
export const InfoIcon = make(Info);
export const CloudIcon = make(Cloud);
export const CameraIcon = make(Camera);
export const ClockIcon = make(ClockCounterClockwise);
export const SidebarIcon = make(SidebarSimple);
export const ListIcon = make(ListBullets);
export const BooksIcon = make(Books);
export const XIcon = make(X);
