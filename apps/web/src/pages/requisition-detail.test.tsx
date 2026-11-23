/** Level 7 — one requisition's page. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { detail } from '../test/fixtures';
import { baseHandlers, fail, fakeApi, ok, renderApp } from '../test/render-app';

const r = detail();

describe('requisition page', () => {
  it('shows progress, details in plain language, and the activity history', async () => {
    fakeApi({ ...baseHandlers(), [`GET /requisitions/${r.id}`]: () => ok(r) });
    renderApp(`/requisitions/${r.id}`, { signedInAs: 'DEV-0004' });

    expect(await screen.findByRole('heading', { name: 'Software Engineer' })).toBeInTheDocument();
    expect(screen.getAllByText('Waiting for manager').length).toBeGreaterThan(0);
    expect(screen.getByText('Dev Manager · Waiting for manager')).toBeInTheDocument();
    expect(screen.getByText('₹12,00,000 – ₹18,00,000')).toBeInTheDocument();
    expect(screen.getByText('3–6 years')).toBeInTheDocument();
    expect(screen.getByText('Not assigned yet')).toBeInTheDocument();
    const activity = screen.getByRole('heading', { name: 'Activity' }).parentElement!;
    expect(within(activity).getByText('Raised and sent to manager')).toBeInTheDocument();
  });

  it('shows "page not found" when the API says 404 (not allowed or does not exist)', async () => {
    fakeApi({
      ...baseHandlers(),
      [`GET /requisitions/${r.id}`]: () => fail(404, 'NOT_FOUND', 'Requisition not found'),
    });
    renderApp(`/requisitions/${r.id}`, { signedInAs: 'DEV-0004' });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
