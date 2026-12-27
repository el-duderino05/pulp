// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import * as Icons from './Icons';

afterEach(cleanup);

const all = Object.entries(Icons);

describe('Icons', () => {
  it('exports every icon the screens use', () => {
    expect(all.map(([name]) => name).sort()).toEqual([
      'AnyHeadingIcon', 'ArrowDownIcon', 'ArrowLeftIcon', 'ArrowSquareOutIcon', 'ArrowUpIcon', 'ArrowUpRightIcon', 'BoldIcon', 'BooksIcon', 'CameraIcon', 'CaretDownIcon', 'ClockIcon', 'CloudIcon', 'CommandIcon', 'CubeIcon', 'DocumentIcon', 'EyeIcon', 'FolderIcon', 'GlobeIcon', 'GripIcon', 'HeadingIcon', 'InfoIcon', 'ItalicIcon',
      'LinkBreakIcon', 'ListIcon', 'LockIcon', 'MapPinIcon', 'MenuIcon', 'NoteIcon', 'OrderedListIcon', 'PencilIcon', 'PlusIcon', 'SearchIcon', 'SidebarIcon', 'StrikeIcon', 'TaskListIcon', 'TrashIcon',
      'UnderlineIcon', 'UserIcon', 'WarningIcon', 'XIcon',
    ]);
  });

  it.each(all)('renders %s as a light-weight hidden svg at 18 px', (_name, Icon) => {
    const { container } = render(<Icon />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.getAttribute('viewBox')).toBe('0 0 256 256');
  });

  it('size prop overrides the default', () => {
    const { container } = render(<Icons.TrashIcon size={24} />);
    expect(container.querySelector('svg')!.getAttribute('width')).toBe('24');
  });

  it('color prop is applied', () => {
    const { container } = render(<Icons.FolderIcon color="red" />);
    expect(container.querySelector('svg')!.getAttribute('fill')).toBe('red');
  });
});
