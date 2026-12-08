/** A3 — Admin → Settings and Email templates (test database; restored afterwards). */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SettingsView, TemplateDetail, TemplateItem, TemplatePreview } from '@hr/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const ADMIN = 'DEV-0001';
const call = (method: 'get' | 'post' | 'patch', path: string, body?: object, code = ADMIN) => {
  const r = request(app)[method](`/api/v1/admin${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};

let settingsBefore: { key: string; value: Prisma.JsonValue }[] = [];
let templateBefore: {
  subjectTemplate: string;
  bodyHtmlTemplate: string;
  isActive: boolean;
} | null = null;
beforeAll(async () => {
  settingsBefore = await prisma.systemSetting.findMany({ select: { key: true, value: true } });
  templateBefore = await prisma.notificationTemplate.findUnique({
    where: { code: 'REQ_SUBMITTED' },
    select: { subjectTemplate: true, bodyHtmlTemplate: true, isActive: true },
  });
});
afterAll(async () => {
  for (const s of settingsBefore) {
    await prisma.systemSetting.update({
      where: { key: s.key },
      data: { value: s.value as Prisma.InputJsonValue },
    });
  }
  if (templateBefore) {
    await prisma.notificationTemplate.update({
      where: { code: 'REQ_SUBMITTED' },
      data: templateBefore,
    });
  }
});

const settings = async () => (await call('get', '/settings')).body.data as SettingsView;
const seen = (v: SettingsView, key: string) => v.items.find((i) => i.key === key)!.updatedAt;
const save = async (changes: { key: string; value: unknown }[]) => {
  const v = await settings();
  return call('patch', '/settings', {
    changes: changes.map((c) => ({ ...c, seenUpdatedAt: seen(v, c.key) })),
  });
};

describe('who may', () => {
  it('Admin and Super Admin only', async () => {
    for (const code of ['DEV-0002', 'DEV-0003', 'DEV-0004']) {
      expect((await call('get', '/settings', undefined, code)).status, code).toBe(403);
      expect((await call('get', '/templates', undefined, code)).status, code).toBe(403);
    }
    expect((await call('get', '/settings', undefined, 'DEV-0007')).status).toBe(200);
  });
});

describe('settings', () => {
  it('each value by its own rule; saved, recorded, and shown with who changed it', async () => {
    const ok = await save([{ key: 'max_upload_mb', value: 15 }]);
    expect(ok.status).toBe(200);
    const item = (ok.body.data as SettingsView).items.find((i) => i.key === 'max_upload_mb')!;
    expect(item).toMatchObject({ value: 15, updatedBy: 'Dev Admin' });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'settings.changed' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audit.changes).toMatchObject({ max_upload_mb: { to: 15 } });

    const bad = await save([
      { key: 'max_upload_mb', value: 50 },
      { key: 'default_time_zone', value: 'Mars/Olympus' },
      { key: 'allowed_currencies', value: [] },
    ]);
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'allowed_currencies',
      'default_time_zone',
      'max_upload_mb',
    ]);
  });

  it('India sent by its old browser name (Asia/Calcutta) is saved as Asia/Kolkata', async () => {
    const res = await save([{ key: 'default_time_zone', value: 'Asia/Calcutta' }]);
    expect(res.status).toBe(200);
    const tz = (res.body.data as SettingsView).items.find((i) => i.key === 'default_time_zone');
    expect(tz?.value).toBe('Asia/Kolkata');
  });

  it('the default currency must be allowed; an old version is refused', async () => {
    const res = await save([{ key: 'default_currency', value: 'USD' }]);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toEqual({
      path: 'default_currency',
      message: 'Must be one of the allowed currencies',
    });
    const both = await save([
      { key: 'allowed_currencies', value: ['INR', 'USD'] },
      { key: 'default_currency', value: 'USD' },
    ]);
    expect(both.status).toBe(200);
    const stale = await call('patch', '/settings', {
      changes: [
        { key: 'default_currency', value: 'INR', seenUpdatedAt: '2020-01-01T00:00:00.000Z' },
      ],
    });
    expect(stale.status).toBe(409);
  });

  it('a new consent wording gets a new version by itself', async () => {
    const before = (await settings()).consentVersion;
    const res = await save([
      {
        key: 'referral.consent_text',
        value: 'I confirm the person agreed to be referred and to be contacted by HR.',
      },
    ]);
    expect(res.status).toBe(200);
    const after = (res.body.data as SettingsView).consentVersion;
    expect(after).not.toBe(before);
    expect(after).toMatch(/^v\d+$/);
  });
});

describe('email templates', () => {
  const open = async () =>
    (await call('get', '/templates/REQ_SUBMITTED')).body.data as TemplateDetail;

  it('lists all; shows the values an email can use; saves a change and marks it edited', async () => {
    const list = (await call('get', '/templates')).body.data as TemplateItem[];
    // Other test files may add a throw-away TEST_ template.
    expect(list.filter((t) => !t.code.startsWith('TEST_')).length).toBe(19);
    let t = await open();
    expect(t.placeholders).toEqual(
      expect.arrayContaining(['requestNo', 'requesterName', 'recipientName', 'portalUrl']),
    );
    expect(t.edited).toBe(false);
    const res = await call('patch', '/templates/REQ_SUBMITTED', {
      subject: 'Please approve {{requestNo}}',
      body: t.body,
      isActive: true,
      updatedAt: t.updatedAt,
    });
    expect(res.status).toBe(200);
    t = res.body.data as TemplateDetail;
    expect(t).toMatchObject({
      subject: 'Please approve {{requestNo}}',
      edited: true,
      updatedBy: 'Dev Admin',
    });
    expect(await prisma.auditLog.count({ where: { action: 'template.changed' } })).toBeGreaterThan(
      0,
    );
    // The old version is refused.
    const stale = await call('patch', '/templates/REQ_SUBMITTED', {
      subject: 'x {{requestNo}}',
      body: t.body,
      isActive: true,
      updatedAt: '2020-01-01T00:00:00.000Z',
    });
    expect(stale.status).toBe(409);
    // Back to the standard wording.
    const reset = await call('post', '/templates/REQ_SUBMITTED/reset', { updatedAt: t.updatedAt });
    expect(reset.status).toBe(200);
    expect((reset.body.data as TemplateDetail).edited).toBe(false);
  });

  it('refuses unknown values, open sections and HTML tags (plain text, D-051)', async () => {
    const t = await open();
    const attempt = (subject: string, body: string) =>
      call('patch', '/templates/REQ_SUBMITTED', {
        subject,
        body,
        isActive: true,
        updatedAt: t.updatedAt,
      });
    const cases: [string, string, RegExp][] = [
      ['Hello {{salary}}', t.body, /Not a value of this email: \{\{salary\}\}/],
      ['Hello', '{{#remarks}}open', /needs its \{\{\/name\}\}/],
      ['<b>Hello</b>', t.body, /Write plain text, without HTML tags/],
      ['Hello', 'x <script>alert(1)</script>', /Write plain text, without HTML tags such as <p>/],
      ['Hello', '<p>Dear {{recipientName}}</p>', /An empty line starts a new paragraph/],
      ['Hello', '<a href="javascript:alert(1)">x</a>', /Write plain text/],
      ['Hello', 'First line<br/>second line', /Write plain text/],
    ];
    for (const [subject, body, message] of cases) {
      const res = await attempt(subject, body);
      expect(res.status, subject + body).toBe(400);
      expect(JSON.stringify(res.body.error.details)).toMatch(message);
    }
  });

  it('preview: the email with made-up values, escaped; nothing saved', async () => {
    const t = await open();
    const res = await call('post', '/templates/REQ_SUBMITTED/preview', {
      subject: '{{requestNo}} from {{requesterName}}',
      body: 'Dear {{recipientName}}\n\nOpen: {{portalUrl}}\n\n2 < 3 & 4 > 1',
    });
    expect(res.status).toBe(200);
    const p = res.body.data as TemplatePreview;
    expect(p.subject).toBe('HR-2026-0042 from Asha Mehta');
    expect(p.html).toContain('Dear Asha Mehta');
    expect(p.html).toContain('href="http://localhost:5173/"');
    expect(p.html).toContain('2 &lt; 3 &amp; 4 &gt; 1'); // a lone < is words, not a tag
    expect(p.text).toContain('Open: http://localhost:5173/');
    expect((await open()).updatedAt).toBe(t.updatedAt);
    expect(
      (await call('post', '/templates/NOPE/preview', { subject: 'x', body: 'y' })).status,
    ).toBe(404);
  });
});
