// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectDesignRules } from '../test/designRules';
import ErrorBanner from './ErrorBanner';

afterEach(cleanup);

describe('ErrorBanner', () => {
  it('shows the message in an alert', () => {
    render(<ErrorBanner message="Nope" onDismiss={() => {}} />);
    expect(screen.getByRole('alert').textContent).toContain('Nope');
  });
  it('is an ochre banner with an icon before the text', () => {
    const { container } = render(<ErrorBanner message="Nope" onDismiss={() => {}} />);
    const banner = container.querySelector('.banner-error')!;
    expect(banner.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(screen.getByRole('alert').textContent).toBe('Nope');
    expectDesignRules(container);
  });
  it('can be dismissed', async () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Nope" onDismiss={onDismiss} />);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
