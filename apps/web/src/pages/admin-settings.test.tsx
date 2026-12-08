/** A3 — Company settings and Email templates (fake server). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CurrentUser, SettingsView, TemplateDetail, TemplateItem } from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';
import { timeZones } from './AdminSettingsPage';

const admin: CurrentUser = {
  ...devEmployee,
  employeeCode: 'DEV-0001',
  roles: ['EMPLOYEE', 'ADMIN'],
  permissions: [...devEmployee.permissions, 'admin.settings', 'admin.templates'],
};
const at = '2026-12-07T06:00:00.000Z';
const view: SettingsView = {
  consentVersion: 'v1',
  items: [
    {
      key: 'default_time_zone',
      value: 'Asia/Kolkata',
      description: '',
      updatedAt: at,
      updatedBy: null,
    },
    { key: 'default_currency', value: 'INR', description: '', updatedAt: at, updatedBy: null },
    { key: 'allowed_currencies', value: ['INR'], description: '', updatedAt: at, updatedBy: null },
    { key: 'max_upload_mb', value: 10, description: '', updatedAt: at, updatedBy: 'Dev Admin' },
    {
      key: 'allowed_upload_types',
      value: ['application/pdf'],
      description: '',
      updatedAt: at,
      updatedBy: null,
    },
    { key: 'import.max_upload_mb', value: 10, description: '', updatedAt: at, updatedBy: null },
    { key: 'import.max_rows', value: 5000, description: '', updatedAt: at, updatedBy: null },
    { key: 'referral.enabled', value: true, description: '', updatedAt: at, updatedBy: null },
    {
      key: 'referral.consent_text',
      value: 'I have the person’s permission to share these details.',
      description: '',
      updatedAt: at,
      updatedBy: null,
    },
    { key: 'approval_reminder_hours', value: 48, description: '', updatedAt: at, updatedBy: null },
    {
      key: 'verification_reminder_hours',
      value: 72,
      description: '',
      updatedAt: null,
      updatedBy: null,
    },
  ],
};
const item: TemplateItem = {
  code: 'REQ_SUBMITTED',
  name: 'Requisition submitted (to manager)',
  subject: '{{requestNo}} waits for your approval',
  isActive: true,
  edited: true,
  updatedAt: at,
  updatedBy: 'Dev Admin',
};
const detail: TemplateDetail = {
  ...item,
  body: '<p>Dear {{recipientName}},</p>',
  placeholders: ['portalUrl', 'recipientName', 'requestNo'],
  standard: { subject: 'S', body: '<p>B</p>' },
};

function show(path: string, extra: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    ...baseHandlers(admin),
    'GET /admin/settings': () => ok(view),
    'GET /admin/templates': () => ok([item]),
    'GET /admin/templates/REQ_SUBMITTED': () => ok(detail),
    ...extra,
  });
  renderApp(path, { signedInAs: 'DEV-0001' });
  const sent = (method: string) =>
    api.calls.filter((c) => c.method === method).map((c) => ({ path: c.path, body: c.body }));
  return { sent, u: userEvent.setup() };
}

describe('company settings', () => {
  it('sends only what changed, with the version seen; shows a problem at its field', async () => {
    const { u, sent } = show('/admin/settings', {
      'PATCH /admin/settings': () =>
        fail(400, 'VALIDATION_FAILED', 'Check the form', [
          { path: 'max_upload_mb', message: 'At most 25 MB' },
        ]),
    });
    const size = await screen.findByLabelText(/Largest resume or attachment/);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(screen.getByText(/Last changed by Dev Admin/)).toBeInTheDocument();
    await u.clear(size);
    await u.type(size, '50');
    expect(screen.getByText('1 change not saved yet')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('At most 25 MB')).toBeInTheDocument();
    expect(sent('PATCH')).toEqual([
      {
        path: '/admin/settings',
        body: { changes: [{ key: 'max_upload_mb', value: 50, seenUpdatedAt: at }] },
      },
    ]);
    expect(screen.getByText(/now v1/)).toBeInTheDocument();
  });

  it('the company time zone shows India (browsers call it Asia/Calcutta), first in the list', async () => {
    show('/admin/settings');
    const zone = await screen.findByLabelText('Company time zone');
    expect(zone).toHaveDisplayValue('Asia/Kolkata (India, IST)');
    expect((zone as HTMLSelectElement).options[0]!.value).toBe('Asia/Kolkata');
    expect(timeZones('Asia/Kolkata').filter((z) => /Kolkata|Calcutta/.test(z))).toEqual([
      'Asia/Kolkata',
    ]);
    expect(timeZones('Europe/Paris')).toContain('Europe/Paris');
  });

  it('HR and employees cannot open it', async () => {
    fakeApi(baseHandlers(devEmployee));
    renderApp('/admin/settings', { signedInAs: devEmployee.employeeCode });
    expect(await screen.findByText(/don.t have access|not allowed|no access/i)).toBeInTheDocument();
  });
});

describe('email templates', () => {
  it('lists them with on / edited, and opens one', async () => {
    show('/admin/templates');
    const row = (await screen.findByRole('link', { name: item.name })).closest('tr')!;
    expect(within(row).getByText('On')).toBeInTheDocument();
    expect(within(row).getByText('Edited')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Email templates' })).toBeInTheDocument();
  });

  it('values listed; preview in a sealed frame; saved with the version seen', async () => {
    const { u, sent } = show('/admin/templates/REQ_SUBMITTED', {
      'POST /admin/templates/REQ_SUBMITTED/preview': () =>
        ok({
          subject: 'HR-2026-0042 waits for your approval',
          html: '<p>Dear Asha</p>',
          text: 'Dear Asha',
        }),
      'PATCH /admin/templates/REQ_SUBMITTED': () => ok(detail),
    });
    const values = await screen.findByRole('list', { name: 'Values' });
    expect(within(values).getByText('{{requestNo}}')).toBeInTheDocument();
    // Plain text (D-051): no HTML is offered.
    expect(
      screen.getByText(/Plain text\. Leave an empty line to start a new paragraph/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/simple HTML/)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Preview' }));
    const frame = await screen.findByTitle('Email preview');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(screen.getByText('HR-2026-0042 waits for your approval')).toBeInTheDocument();
    await u.clear(screen.getByLabelText(/Subject/));
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Write a subject')).toBeInTheDocument();
    // In user-event, '{{' types one '{'.
    await u.type(screen.getByLabelText(/Subject/), 'Please approve {{{{requestNo}}');
    await u.click(screen.getByRole('checkbox', { name: 'Send this email (on)' }));
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PATCH')).toHaveLength(1));
    expect(sent('PATCH')[0]!.body).toEqual({
      subject: 'Please approve {{requestNo}}',
      body: detail.body,
      isActive: false,
      updatedAt: at,
    });
  });

  it('back to the standard wording asks first', async () => {
    const { u, sent } = show('/admin/templates/REQ_SUBMITTED', {
      'POST /admin/templates/REQ_SUBMITTED/reset': () => ok({ ...detail, edited: false }),
    });
    await u.click(await screen.findByRole('button', { name: 'Back to the standard wording' }));
    expect(sent('POST')).toEqual([]);
    await u.click(screen.getByRole('button', { name: 'Yes, put it back' }));
    await waitFor(() =>
      expect(sent('POST')).toEqual([
        { path: '/admin/templates/REQ_SUBMITTED/reset', body: { updatedAt: at } },
      ]),
    );
  });
});
