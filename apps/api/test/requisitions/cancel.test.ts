/**
 * Level 10A — the requester cancels until the manager decides (test database).
 * Dev Employee (DEV-0004) → manager Dev Manager (DEV-0003). Dev HR = DEV-0002.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RequisitionInput } from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });

let masters: Pick<RequisitionInput, 'jobRoleId' | 'locationId' | 'domainId' | 'employmentTypeId'>;
beforeAll(async () => {
  const [jobRole, location, domain, employmentType] = await Promise.all([
    prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } }),
    prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } }),
    prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } }),
    prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } }),
  ]);
  masters = {
    jobRoleId: jobRole.id,
    locationId: location.id,
    domainId: domain.id,
    employmentTypeId: employmentType.id,
  };
});

const input = (overrides: Partial<RequisitionInput> = {}): RequisitionInput => ({
  ...masters,
  hiringType: 'NEW_POSITION',
  priority: 'MEDIUM',
  vacancyCount: 1,
  minExperienceYears: 2,
  maxExperienceYears: 4,
  reasonForHiring: 'Growth',
  jobDescription: 'Build things',
  requiredSkills: ['TypeScript'],
  ...overrides,
});

async function raise() {
  const res = await request(app).post('/api/v1/requisitions').set(as('DEV-0004')).send(input());
  expect(res.status).toBe(201);
  return res.body.data as { id: string; version: number; requestNo: string };
}

const decide = (id: string, body: object) =>
  request(app).post(`/api/v1/requisitions/${id}/manager-decision`).set(as('DEV-0003')).send(body);
const auditFor = (res: request.Response) =>
  prisma.auditLog.findMany({ where: { requestId: String(res.headers['x-request-id']) } });
const cancel = (id: string, body: object, code = 'DEV-0004') =>
  request(app).post(`/api/v1/requisitions/${id}/cancel`).set(as(code)).send(body);
const get = async (path: string, code = 'DEV-0004') =>
  (await request(app).get(`/api/v1/requisitions/${path}`).set(as(code))).body.data;
const reason = 'No longer needed';
const queueIds = async (filter: string) =>
  (await get(`manager-queue?filter=${filter}&pageSize=100`, 'DEV-0003')).items.map(
    (i: { id: string }) => i.id,
  );
/** Raised, then sent back by the manager: version 2. */
async function sentBack() {
  const r = await raise();
  await decide(r.id, { decision: 'CHANGES_REQUESTED', remarks: 'More detail', version: 1 });
  return r;
}

describe('cancelling', () => {
  it('while waiting for the manager: cancelled, recorded, manager emailed, audited', async () => {
    const r = await raise();
    expect((await get(r.id)).allowedActions).toEqual(['CANCEL']);
    const res = await cancel(r.id, { reason: ` ${reason} `, version: 1 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      recruitmentStatus: 'CANCELLED',
      managerStatus: 'PENDING',
      hrStatus: 'NOT_STARTED',
      positionsCancelled: 1,
      version: 2,
      allowedActions: [],
    });
    expect(res.body.data.history.at(-1)).toMatchObject({
      eventType: 'CANCELLED',
      actor: 'Dev Employee',
      remarks: reason,
    });
    const row = await prisma.requisition.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.cancellationReason).toBe(reason);
    const emails = await prisma.notificationOutbox.findMany({
      where: { relatedEntityId: r.id, templateCode: 'REQ_CANCELLED' },
    });
    expect(emails.map((e) => e.recipientEmail)).toEqual(['manager@dev.example.com']);
    expect((await auditFor(res)).map((a) => a.action)).toEqual(['requisition.cancelled']);
  });

  it('while the manager asked for changes', async () => {
    const r = await sentBack();
    expect((await get(r.id)).allowedActions).toEqual(['RESUBMIT', 'CANCEL']);
    const res = await cancel(r.id, { reason, version: 2 });
    expect(res.status).toBe(200);
    expect(res.body.data.allowedActions).toEqual([]);
  });

  it('needs a reason', async () => {
    const r = await raise();
    for (const bad of [{}, { reason: '  ' }, { reason: 'x'.repeat(2001) }]) {
      expect((await cancel(r.id, { ...bad, version: 1 })).status).toBe(400);
    }
    expect((await get(r.id)).version).toBe(1);
  });

  it.each([
    ['approved', { decision: 'APPROVED' }],
    ['rejected', { decision: 'REJECTED', remarks: 'x' }],
  ])('not after the manager %s it', async (_label, body) => {
    const r = await raise();
    await decide(r.id, { ...body, version: 1 });
    expect((await get(r.id)).allowedActions).not.toContain('CANCEL');
    const res = await cancel(r.id, { reason, version: 2 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('manager has already decided');
    expect((await get(r.id)).recruitmentStatus).toBe('NOT_STARTED');
  });

  it('not after HR asked a question or approved', async () => {
    for (const body of [
      { decision: 'CLARIFICATION_REQUIRED', remarks: 'Why?' },
      { decision: 'APPROVED' },
    ]) {
      const r = await raise();
      await decide(r.id, { decision: 'APPROVED', version: 1 });
      await request(app)
        .post(`/api/v1/requisitions/${r.id}/hr-decision`)
        .set(as('DEV-0002'))
        .send({ ...body, version: 2 });
      expect((await get(r.id)).allowedActions).not.toContain('CANCEL');
      expect((await cancel(r.id, { reason, version: 3 })).status).toBe(409);
    }
  });

  it('only the requester: manager and HR 403, others 404, audited; nothing changes', async () => {
    const r = await raise();
    for (const [code, status] of [
      ['DEV-0003', 403],
      ['DEV-0002', 403],
      ['DEV-0005', 404],
      ['DEV-0006', 404],
      ['DEV-0001', 404],
    ] as const) {
      const res = await cancel(r.id, { reason, version: 1 }, code);
      expect(res.status, code).toBe(status);
      expect(await auditFor(res)).toContainEqual(
        expect.objectContaining({ action: 'requisition.cancel_denied', outcome: 'DENIED' }),
      );
    }
    expect(
      (await cancel('00000000-0000-4000-8000-000000000000', { reason, version: 1 })).status,
    ).toBe(404);
    expect(await get(r.id)).toMatchObject({ version: 1, recruitmentStatus: 'NOT_STARTED' });
  });
});

describe('a cancelled requisition', () => {
  it('cannot be decided, edited or cancelled again', async () => {
    const r = await raise();
    await cancel(r.id, { reason, version: 1 });
    const decided = await decide(r.id, { decision: 'APPROVED', version: 2 });
    expect(decided.status).toBe(409);
    expect(decided.body.error.message).toContain('cancelled');
    expect((await cancel(r.id, { reason, version: 2 })).status).toBe(409);

    const back = await sentBack();
    await cancel(back.id, { reason, version: 2 });
    const edit = await request(app)
      .put(`/api/v1/requisitions/${back.id}`)
      .set(as('DEV-0004'))
      .send({ ...input(), version: 3 });
    expect(edit.status).toBe(409);
    expect(edit.body.error.message).toContain('was cancelled');
    expect((await get(r.id, 'DEV-0003')).allowedActions).toEqual([]);
    expect((await get(r.id, 'DEV-0002')).allowedActions).toEqual([]);
  });

  it('leaves the manager’s waiting list and is listed with the decided ones', async () => {
    const r = await raise();
    expect(await queueIds('pending')).toContain(r.id);
    await cancel(r.id, { reason, version: 1 });
    expect(await queueIds('pending')).not.toContain(r.id);
    expect(await queueIds('decided')).toContain(r.id);
    for (const filter of ['pending', 'clarification', 'decided']) {
      const hr = await get(`hr-queue?filter=${filter}&pageSize=100`, 'DEV-0002');
      expect(hr.items.map((i: { id: string }) => i.id)).not.toContain(r.id);
    }
  });

  it('counts as closed for the requester, and waits for nobody', async () => {
    const before = await get('mine/summary');
    const a = await raise();
    const b = await sentBack();
    expect(await get('mine/summary')).toMatchObject({
      total: before.total + 2,
      waitingForManager: before.waitingForManager + 1,
      needsYourAction: before.needsYourAction + 1,
    });
    await cancel(a.id, { reason, version: 1 });
    await cancel(b.id, { reason, version: 2 });
    expect(await get('mine/summary')).toEqual({
      ...before,
      total: before.total + 2,
      closed: before.closed + 2,
    });
    const open = await get('mine?filter=open&pageSize=100');
    expect(open.items.map((i: { id: string }) => i.id)).not.toContain(a.id);
  });
});

describe('at the same moment', () => {
  const approve = { decision: 'APPROVED', version: 1 };
  const askChanges = { decision: 'CHANGES_REQUESTED', remarks: 'x', version: 1 };
  it.each([
    ['cancel just before the manager approves', 'cancel', approve],
    ['cancel just after the manager approves', 'manager', approve],
    ['cancel just before the manager asks for changes', 'cancel', askChanges],
    ['cancel just after the manager asks for changes', 'manager', askChanges],
  ] as const)('%s: only the first counts', async (_label, first, body) => {
    const r = await raise();
    const calls = {
      cancel: () => cancel(r.id, { reason, version: 1 }).then(),
      manager: () => decide(r.id, body).then(),
    };
    const order: ('cancel' | 'manager')[] =
      first === 'cancel' ? ['cancel', 'manager'] : ['manager', 'cancel'];
    const { pending } = await prisma.$transaction(
      async (tx) => {
        // Both have read "version 1"; they save in this order once the row is released.
        await tx.$queryRaw`SELECT 1 FROM requisitions WHERE id = ${r.id}::uuid FOR UPDATE`;
        const started: Promise<request.Response>[] = [];
        for (const [i, who] of order.entries()) {
          started.push(calls[who]());
          for (let waiting = 0; waiting <= i;) {
            await new Promise((done) => setTimeout(done, 50));
            const [row] = await tx.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            waiting = row?.n ?? 0;
          }
        }
        return { pending: started };
      },
      { timeout: 30_000 },
    );
    expect((await Promise.all(pending)).map((x) => x.status)).toEqual([200, 409]);
    expect(await get(r.id)).toMatchObject({
      version: 2,
      recruitmentStatus: first === 'cancel' ? 'CANCELLED' : 'NOT_STARTED',
    });
  });

  it('an old screen cannot cancel', async () => {
    const r = await sentBack();
    expect((await cancel(r.id, { reason, version: 1 })).status).toBe(409);
  });
});
