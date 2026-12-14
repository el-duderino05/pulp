// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { expectDesignRules } from '../test/designRules';
import ConfirmDialog from './ConfirmDialog';

afterEach(cleanup);

const show = (danger?: boolean) =>
  render(<ConfirmDialog title="T" message="M" confirmLabel="Go" danger={danger} onConfirm={vi.fn()} onCancel={vi.fn()} />);

describe('ConfirmDialog', () => {
  it('danger: the confirm button is outlined with a trash icon', () => {
    const { container } = show(true);
    const b = screen.getByRole('button', { name: 'Go' });
    expect(b.classList.contains('btn-destructive')).toBe(true);
    expect(b.querySelector('svg')).not.toBeNull();
    expectDesignRules(container);
  });
  it('otherwise the confirm button is the main button', () => {
    const { container } = show();
    const b = screen.getByRole('button', { name: 'Go' });
    expect(b.classList.contains('btn-main')).toBe(true);
    expect(b.classList.contains('btn-destructive')).toBe(false);
    expectDesignRules(container);
  });
});
