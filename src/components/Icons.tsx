// SPDX-License-Identifier: MPL-2.0
import {
  Books, Camera, CaretDown, Cube, ClockCounterClockwise, Cloud, DotsSixVertical, FileText, Folder, Info, ListBullets, ListChecks, ListNumbers, Lock, MapPin, Note, Plus,
  SidebarSimple, ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, ArrowSquareOut, Eye, Globe, List, LinkBreak, MagnifyingGlass, PencilSimple, TextB, Terminal, TextH, TextHTwo, TextItalic, TextStrikethrough, TextUnderline, Trash, User, WarningCircle, X,
  type Icon,
} from '@phosphor-icons/react';

type P = { size?: number; color?: string };

const make = (Glyph: Icon, defaultColor = 'currentColor', name?: string) =>
  ({ size = 18, color = defaultColor }: P) => <Glyph size={size} color={color} weight="light" aria-hidden="true" data-icon={name} />;

export const FolderIcon = make(Folder, 'var(--teal)');
export const DocumentIcon = make(FileText, 'var(--muted)', 'file-text');
export const NoteIcon = make(Note, 'var(--muted)', 'note');
export const UserIcon = make(User, 'var(--muted)', 'user');
export const MapPinIcon = make(MapPin, 'var(--muted)', 'map-pin');
export const CubeIcon = make(Cube, 'var(--muted)', 'cube');
export const CaretDownIcon = make(CaretDown);
export const LockIcon = make(Lock, 'var(--muted)');
export const TrashIcon = make(Trash);
export const PlusIcon = make(Plus);
export const WarningIcon = make(WarningCircle);
export const InfoIcon = make(Info);
export const CloudIcon = make(Cloud);
export const CameraIcon = make(Camera);
export const ClockIcon = make(ClockCounterClockwise);
export const SidebarIcon = make(SidebarSimple);
export const MenuIcon = make(List);
export const ListIcon = make(ListBullets);
export const BooksIcon = make(Books);
export const XIcon = make(X);
export const GripIcon = make(DotsSixVertical, 'var(--muted)');
export const BoldIcon = make(TextB);
export const ItalicIcon = make(TextItalic);
export const UnderlineIcon = make(TextUnderline);
export const StrikeIcon = make(TextStrikethrough);
export const AnyHeadingIcon = make(TextH, 'var(--muted)', 'text-h');
export const CommandIcon = make(Terminal, 'var(--muted)', 'terminal');
export const HeadingIcon = make(TextHTwo);
export const OrderedListIcon = make(ListNumbers);
export const TaskListIcon = make(ListChecks);
export const PencilIcon = make(PencilSimple);
export const ArrowUpIcon = make(ArrowUp);
export const ArrowDownIcon = make(ArrowDown);
export const ArrowLeftIcon = make(ArrowLeft);
export const ArrowUpRightIcon = make(ArrowUpRight);
export const EyeIcon = make(Eye);
export const ArrowSquareOutIcon = make(ArrowSquareOut);
export const GlobeIcon = make(Globe, 'var(--muted)');
export const SearchIcon = make(MagnifyingGlass, 'var(--muted)');
export const LinkBreakIcon = make(LinkBreak);
