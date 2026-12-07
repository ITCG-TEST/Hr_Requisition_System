/** The menu can hide its words (icons only) and show them again; the choice is kept. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { baseHandlers, devEmployee, fakeApi, ok, renderApp } from '../test/render-app';

function show() {
  fakeApi({
    ...baseHandlers(devEmployee),
    'GET /requisitions/mine/summary': () =>
      ok({ total: 0, needsYourAction: 0, waitingForManager: 0, waitingForHr: 0, inRecruitment: 0 }),
    'GET /requisitions/mine': () => ok({ items: [], total: 0, page: 1, pageSize: 10 }),
  });
  renderApp('/', { signedInAs: devEmployee.employeeCode });
  return userEvent.setup();
}

afterEach(() => localStorage.clear());

describe('the menu', () => {
  it('the arrow hides the words and shows them again; the links keep their names', async () => {
    const user = show();
    const arrow = await screen.findByRole('button', { name: 'Hide the menu words' });
    expect(arrow).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Raise requisition', { selector: 'nav a span' })).not.toHaveClass(
      'md:sr-only',
    );

    await user.click(arrow);
    const back = screen.getByRole('button', { name: 'Show the menu words' });
    expect(back).toHaveAttribute('aria-expanded', 'false');
    // Words are hidden visually but still read out, with a tooltip on each icon.
    const link = within(screen.getByRole('navigation', { name: 'Main menu' })).getByRole('link', {
      name: 'Raise requisition',
    });
    expect(link).toHaveAttribute('title', 'Raise requisition');
    expect(screen.getByText('Raise requisition', { selector: 'nav a span' })).toHaveClass(
      'md:sr-only',
    );
    expect(
      within(screen.getByRole('navigation', { name: 'Main menu' })).getByRole('img', {
        name: 'ITCG',
      }),
    ).toHaveAttribute('src', '/itcg-emblem-white.png');
    expect(localStorage.getItem('hr.menuNarrow')).toBe('1');

    await user.click(back);
    expect(screen.getByRole('button', { name: 'Hide the menu words' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Main menu' })).getByRole('img', {
        name: 'ITCG Delivering Technology',
      }),
    ).toBeInTheDocument();
    expect(localStorage.getItem('hr.menuNarrow')).toBe('0');
  });

  it('the choice is remembered on the next visit', async () => {
    localStorage.setItem('hr.menuNarrow', '1');
    show();
    expect(await screen.findByRole('button', { name: 'Show the menu words' })).toBeInTheDocument();
  });
});
