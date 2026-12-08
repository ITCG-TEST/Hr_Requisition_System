/** A4 — Admin → Audit log (test database). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AuditEntry, AuditOptions, Page } from '@hr/shared';
import { startOfCompanyDay } from '../../src/admin/audit-admin';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const get = (path: string, code = 'DEV-0001') =>
  request(app).get(`/api/v1/admin/audit${path}`).set('X-Dev-User', code);
const entries = async (query: string) =>
  ((await get(`?pageSize=100&${query}`)).body.data as Page<AuditEntry>).items;

const TAG = randomUUID().slice(0, 8);
let hrName: string;
beforeAll(async () => {
  const hr = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0002' } });
  hrName = hr.fullName;
  await prisma.auditLog.createMany({
    data: [
      {
        action: 'user.updated',
        entityType: 'user',
        actorId: hr.id,
        changes: { tag: TAG, fullName: { from: 'A', to: 'B' } },
      },
      {
        action: 'candidate.created',
        entityType: 'candidate',
        actorId: hr.id,
        changes: { tag: TAG, candidateNo: 'CAN-2026-0999' },
      },
      {
        action: 'auth.access_denied',
        entityType: 'route',
        outcome: 'DENIED',
        changes: { tag: TAG },
      },
    ],
  });
});

describe('the audit log', () => {
  it('Admin and Super Admin only', async () => {
    for (const code of ['DEV-0002', 'DEV-0003', 'DEV-0004']) {
      expect((await get('', code)).status, code).toBe(403);
    }
    expect((await get('', 'DEV-0007')).status).toBe(200);
  });

  it('details for admin areas; HR data hidden (SEC-004)', async () => {
    const all = (await entries('')).filter(
      (e) => JSON.stringify(e.details ?? '').includes(TAG) || e.detailsHidden,
    );
    const user = all.find(
      (e) => e.action === 'user.updated' && JSON.stringify(e.details).includes(TAG),
    )!;
    expect(user).toMatchObject({ actor: hrName, outcome: 'SUCCESS', detailsHidden: false });
    const candidate = (await entries('action=candidate.created'))[0]!;
    expect(candidate).toMatchObject({ details: null, detailsHidden: true });
    expect(JSON.stringify(candidate)).not.toContain('CAN-2026-0999');
  });

  it('filters: area, one action, outcome, who, dates', async () => {
    expect((await entries('action=user')).every((e) => e.action.startsWith('user.'))).toBe(true);
    expect((await entries('action=user.updated')).every((e) => e.action === 'user.updated')).toBe(
      true,
    );
    const denied = await entries('outcome=DENIED');
    expect(denied.length).toBeGreaterThan(0);
    expect(denied.every((e) => e.outcome === 'DENIED')).toBe(true);
    expect(
      (await entries(`actor=${encodeURIComponent(hrName.slice(0, 5))}`)).every(
        (e) => e.actor === hrName,
      ),
    ).toBe(true);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    expect((await entries(`from=${today}&to=${today}&action=user.updated`)).length).toBeGreaterThan(
      0,
    );
    expect(await entries('to=2020-01-01')).toEqual([]);
    expect((await get('?from=2026-12-09&to=2026-12-01')).status).toBe(400);
    expect((await get('?action=DROP TABLE')).status).toBe(400);
  });

  it('the areas and actions recorded, for the filter', async () => {
    const o = (await get('/options')).body.data as AuditOptions;
    expect(o.areas.find((a) => a.area === 'user')?.actions).toContain('user.updated');
    expect(o.areas.find((a) => a.area === 'candidate')?.actions).toContain('candidate.created');
  });

  it('a company day starts at midnight in the company time zone', () => {
    expect(startOfCompanyDay('2026-12-08', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-07T18:30:00.000Z',
    );
    expect(startOfCompanyDay('2026-12-08', 'UTC').toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });
});
