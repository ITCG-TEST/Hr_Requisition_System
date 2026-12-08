/**
 * R1 — reports: the totals for a period, with made-up records in a department of their
 * own (so other tests' records never count). Includes a requisition raised at 01:30 on
 * 1 April company time (still 31 March in UTC): it belongs to April.
 */
import { randomUUID } from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ReportSummary } from '@hr/shared';
import { funnelStage, requisitionStage, summarizeDays } from '../../src/reports/report-service';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const get = (path: string, code = HR) => request(app).get(`/api/v1${path}`).set('X-Dev-User', code);
const MARCH = 'from=2025-03-01&to=2025-03-31';

let dept: string;
let otherDept: string;
let names: { sourceA: string; sourceB: string; reason: string };
const tag = randomUUID().slice(0, 6);
const report = async (query: string) => {
  const res = await get(`/reports?departmentId=${dept}&${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as ReportSummary;
};

beforeAll(async () => {
  const id = async <T extends { id: string }>(p: Promise<T>) => (await p).id;
  const user = (employeeCode: string) =>
    id(prisma.user.findUniqueOrThrow({ where: { employeeCode } }));
  const hr = await user('DEV-0002');
  const employee = await user('DEV-0004');
  const manager = await user('DEV-0003');
  dept = await id(prisma.department.create({ data: { code: `R1-${tag}`, name: `R1 ${tag}` } }));
  otherDept = await id(
    prisma.department.create({ data: { code: `R1X-${tag}`, name: `R1 other ${tag}` } }),
  );
  // The seeded lists (other tests count them, so none are added here).
  const [srcA, srcB] = await prisma.candidateSource.findMany({ orderBy: { code: 'asc' }, take: 2 });
  const why = await prisma.nonJoiningReason.findFirstOrThrow({ orderBy: { code: 'asc' } });
  names = { sourceA: srcA!.name, sourceB: srcB!.name, reason: why.name };
  const sourceA = srcA!.id;
  const sourceB = srcB!.id;
  const reason = why.id;
  const firstOf = <T extends { id: string }>(rows: T[]) => rows[0]!.id;
  const base = {
    requesterId: employee,
    managerId: manager,
    requisitionDate: new Date('2025-03-01'),
    jobRoleId: firstOf(await prisma.designation.findMany({ take: 1 })),
    locationId: firstOf(await prisma.location.findMany({ take: 1 })),
    domainId: firstOf(await prisma.domain.findMany({ take: 1 })),
    employmentTypeId: firstOf(await prisma.employmentType.findMany({ take: 1 })),
    hiringType: 'NEW_POSITION' as const,
    priority: 'HIGH' as const,
    minExperienceYears: 1,
    maxExperienceYears: 3,
    reasonForHiring: 'x',
    jobDescription: 'x',
    requiredSkills: ['x'],
  };
  const requisition = (createdAt: string, extra: object, departmentId = dept) =>
    prisma.requisition.create({
      data: {
        ...base,
        departmentId,
        requestNo: `R1-${randomUUID().slice(0, 8)}`,
        vacancyCount: 1,
        createdAt: new Date(createdAt),
        ...extra,
      },
    });
  const approval = (requisitionId: string, stage: 'MANAGER' | 'HR', decision: string, at: string) =>
    prisma.requisitionApproval.create({
      data: {
        requisitionId,
        stage,
        cycle: 1,
        decision: decision as 'APPROVED',
        actorId: stage === 'HR' ? hr : manager,
        remarks: decision === 'APPROVED' ? null : 'Made up reason',
        decidedAt: new Date(at),
      },
    });
  const approved = { managerStatus: 'APPROVED', hrStatus: 'APPROVED' } as const;

  // A: approved, 4 positions: 1 filled, 1 cancelled, 2 open; manager after 2 days, HR after 5.
  const a = await requisition('2025-03-01T06:00:00Z', {
    ...approved,
    recruitmentStatus: 'IN_PROGRESS',
    vacancyCount: 4,
    positionsFilled: 1,
    positionsCancelled: 1,
    cancellationReason: 'Made up',
  });
  await approval(a.id, 'MANAGER', 'APPROVED', '2025-03-03T06:00:00Z');
  await approval(a.id, 'HR', 'APPROVED', '2025-03-06T06:00:00Z');
  // B: waiting for the manager.  C: cancelled.  D: rejected by the manager after 1 day.
  await requisition('2025-03-10T06:00:00Z', {});
  await requisition('2025-03-11T06:00:00Z', {
    recruitmentStatus: 'CANCELLED',
    positionsCancelled: 1,
    cancellationReason: 'Made up',
  });
  const d = await requisition('2025-03-12T06:00:00Z', { managerStatus: 'REJECTED' });
  await approval(d.id, 'MANAGER', 'REJECTED', '2025-03-13T06:00:00Z');
  // E: approved and closed: 1 of 2 filled, 1 cancelled.
  await requisition('2025-03-20T06:00:00Z', {
    ...approved,
    recruitmentStatus: 'CLOSED',
    vacancyCount: 2,
    positionsFilled: 1,
    positionsCancelled: 1,
    cancellationReason: 'Made up',
  });
  // F: 01:30 on 1 April in India = 31 March 20:00 UTC → April.
  await requisition('2025-03-31T20:00:00Z', {});
  // Another department, same month: never counted here.
  const other = await requisition('2025-03-15T06:00:00Z', approved, otherDept);

  // Applications to A.
  let n = 0;
  const application = async (extra: {
    createdAt?: string;
    isLegacy?: boolean;
    receivedDate?: string;
    sourceId?: string;
    finalDecision?: string;
    recruiterId?: string;
    legacyRecruiterName?: string;
    requisitionId?: string;
  }) => {
    n += 1;
    const candidate = await prisma.candidate.create({
      data: {
        candidateNo: `R1C-${tag}-${n}`,
        fullName: `Made Up ${n}`,
        sourceId: sourceA,
        receivedDate: new Date(
          extra.receivedDate ?? (extra.createdAt ?? '2025-03-05').slice(0, 10),
        ),
        origin: extra.isLegacy ? 'IMPORT' : 'DIRECT',
        createdById: hr,
      },
    });
    return prisma.candidateRequisition.create({
      data: {
        candidateId: candidate.id,
        requisitionId: extra.requisitionId ?? a.id,
        createdById: hr,
        isLegacy: extra.isLegacy ?? false,
        createdAt: new Date(extra.createdAt ?? '2025-03-05T06:00:00Z'),
        finalDecision: (extra.finalDecision ?? 'IN_PROGRESS') as 'IN_PROGRESS',
        ...(extra.sourceId ? { sourceId: extra.sourceId } : {}),
        ...(extra.recruiterId ? { recruiterId: extra.recruiterId } : {}),
        ...(extra.legacyRecruiterName ? { legacyRecruiterName: extra.legacyRecruiterName } : {}),
      },
    });
  };
  // 1: only applied.
  await application({ recruiterId: hr });
  // 2: screened.
  const two = await application({ recruiterId: hr });
  await prisma.screening.create({ data: { applicationId: two.id, status: 'SELECTED' } });
  // 3: interviewed, rejected.
  const three = await application({ finalDecision: 'REJECTED' });
  await prisma.interview.create({
    data: {
      applicationId: three.id,
      roundNumber: 1,
      interviewerId: manager,
      status: 'COMPLETED',
      result: 'REJECTED',
      createdById: hr,
    },
  });
  // 4: offer declined.
  const four = await application({ finalDecision: 'OFFER_DECLINED' });
  await prisma.candidateDecision.create({
    data: { applicationId: four.id, decision: 'OFFER_DECLINED', decidedById: hr },
  });
  // 5: joined on 25 March: 20 days after applying, 19 after HR's approval. Source B.
  const five = await application({ finalDecision: 'JOINED', sourceId: sourceB, recruiterId: hr });
  await prisma.candidateJoining.create({
    data: {
      applicationId: five.id,
      status: 'JOINED',
      joiningDate: new Date('2025-03-25'),
      recordedById: hr,
    },
  });
  // 6: did not join (a reason).
  const six = await application({ finalDecision: 'NOT_JOINED' });
  await prisma.candidateJoining.create({
    data: {
      applicationId: six.id,
      status: 'NOT_JOINED',
      nonJoiningReasonId: reason,
      remarks: 'Made up',
      recordedById: hr,
    },
  });
  // 7: an old imported record received on 10 March (imported today).
  await application({
    isLegacy: true,
    receivedDate: '2025-03-10',
    createdAt: new Date().toISOString(),
    finalDecision: 'NOT_RECORDED',
    legacyRecruiterName: 'Old Recruiter',
  });
  // 9: applied in March to the other department: never counted here.
  await application({ requisitionId: other.id });
  // 8: applied in April: not in March.
  await application({ createdAt: '2025-04-02T06:00:00Z' });

  // Referrals for A: one joined in March, one submitted in April.
  const referral = (createdAt: string, status: 'JOINED' | 'SUBMITTED') =>
    prisma.referral.create({
      data: {
        referralNo: `R1F-${randomUUID().slice(0, 8)}`,
        category: 'ACTIVE_VACANCY',
        referrerId: employee,
        requisitionId: a.id,
        candidateName: 'Made Up Referral',
        phone: '9000000000',
        consentGiven: true,
        consentTextVersion: 'v1',
        consentText: 'x',
        consentAt: new Date(createdAt),
        status,
        createdAt: new Date(createdAt),
      },
    });
  await referral('2025-03-08T06:00:00Z', 'JOINED');
  await referral('2025-04-08T06:00:00Z', 'SUBMITTED');
});

describe('reports: the numbers', () => {
  it('requisitions raised in March, by stage, positions and approval days', async () => {
    const r = await report(MARCH);
    expect(r.department).toBe(`R1 ${tag}`);
    expect(r.requisitions.raised).toBe(5); // F is April (company time); the other dept never
    expect(r.requisitions.byStage).toEqual({
      WITH_MANAGER: 1,
      CHANGES_REQUESTED: 0,
      WITH_HR: 0,
      APPROVED: 2,
      REJECTED: 1,
      CANCELLED: 1,
    });
    expect(r.requisitions.positions).toEqual({ requested: 6, filled: 2, cancelled: 2, open: 2 });
    expect(r.requisitions.daysToManager).toEqual({
      count: 2,
      median: 1.5,
      average: 1.5,
      fastest: 1,
      slowest: 2,
    });
    expect(r.requisitions.daysToApproval.median).toBe(5);
    expect(r.requisitions.byDepartment).toEqual([
      { name: `R1 ${tag}`, raised: 5, approved: 2, positions: 6, filled: 2, open: 2 },
    ]);
  });

  it('the hiring funnel counts how far each application got', async () => {
    const r = await report(MARCH);
    expect(r.applications.total).toBe(7);
    expect(r.applications.funnel).toEqual({
      APPLIED: 7,
      SCREENED: 5,
      INTERVIEWED: 4,
      OFFERED: 3,
      JOINED: 1,
    });
    expect(r.applications.outcomes).toEqual([
      { name: 'In progress', count: 2 },
      { name: 'Rejected', count: 1 },
      { name: 'Offer declined', count: 1 },
      { name: 'Joined', count: 1 },
      { name: 'Not joined', count: 1 },
      { name: 'Not recorded', count: 1 },
    ]);
  });

  it('sources, not-joining reasons and recruiters', async () => {
    const r = await report(MARCH);
    expect(r.applications.sources).toEqual([
      { name: names.sourceA, applications: 6, joined: 0 },
      { name: names.sourceB, applications: 1, joined: 1 },
    ]);
    expect(r.applications.notJoiningReasons).toEqual([{ name: names.reason, count: 1 }]);
    expect(r.applications.recruiters).toEqual([
      { name: 'Dev HR', applications: 3, joined: 1 }, // a tie: A–Z
      { name: 'Not assigned', applications: 3, joined: 0 },
      { name: 'Old Recruiter', applications: 1, joined: 0 },
    ]);
  });

  it('time to hire, from applying and from approval, for who joined in the period', async () => {
    const r = await report(MARCH);
    expect(r.timeToHire.fromApplication).toMatchObject({ count: 1, median: 20 });
    expect(r.timeToHire.fromApproval).toMatchObject({ count: 1, median: 19 });
  });

  it('referrals submitted in the period', async () => {
    const r = await report(MARCH);
    expect(r.referrals).toEqual({
      submitted: 1,
      byStatus: [{ name: 'Joined', count: 1 }],
      joined: 1,
    });
  });

  it('old imported records can be left out', async () => {
    const r = await report(`${MARCH}&old=false`);
    expect(r.includesOld).toBe(false);
    expect(r.applications.total).toBe(6);
    expect(r.applications.recruiters.map((x) => x.name)).not.toContain('Old Recruiter');
  });

  it('April holds the requisition raised at 01:30 on 1 April company time', async () => {
    const r = await report('from=2025-04-01&to=2025-04-30');
    expect(r.requisitions.raised).toBe(1);
    expect(r.applications.total).toBe(1);
    expect(r.referrals.submitted).toBe(1);
    expect(r.timeToHire.fromApplication.count).toBe(0);
  });

  it('a department with nothing in it gives zeros, not errors', async () => {
    const res = await get(`/reports?departmentId=${otherDept}&from=2025-01-01&to=2025-01-31`);
    expect(res.status).toBe(200);
    const r = res.body.data as ReportSummary;
    expect(r.requisitions.raised).toBe(0);
    expect(r.requisitions.daysToManager).toEqual({
      count: 0,
      median: null,
      average: null,
      fastest: null,
      slowest: null,
    });
    expect(r.applications.funnel.APPLIED).toBe(0);
    expect(r.departments.some((x) => x.id === dept)).toBe(true);
  });
});

describe('reports: who may see them, and wrong input', () => {
  it('HR only: Admin, Super Admin, manager and employee are refused', async () => {
    for (const code of ['DEV-0001', 'DEV-0007', 'DEV-0003', 'DEV-0004']) {
      expect((await get('/reports', code)).status).toBe(403);
      expect((await get('/reports/export', code)).status).toBe(403);
    }
  });

  it('refuses wrong dates, an end before the start, and an unknown department', async () => {
    expect((await get('/reports?from=2025-02-30')).status).toBe(400);
    expect((await get('/reports?from=&to=&departmentId=')).status).toBe(200); // empty = all
    const back = await get('/reports?from=2025-03-10&to=2025-03-01');
    expect(back.status).toBe(400);
    expect(back.body.error.details[0]).toMatchObject({ path: 'to' });
    expect((await get('/reports?departmentId=nope')).status).toBe(400);
    const unknown = await get(`/reports?departmentId=${randomUUID()}`);
    expect(unknown.status).toBe(422);
    expect((await get('/reports?old=maybe')).status).toBe(400);
  });

  it('report.view without report.export: the report, but not the Excel file', async () => {
    const role = await prisma.role.create({
      data: {
        code: `R1V_${tag}`,
        name: 'Reports, view only (test)',
        permissions: {
          create: [
            { permission: { connect: { code: 'report.view' } } },
            { permission: { connect: { code: 'requisition.view_own' } } },
          ],
        },
      },
    });
    const dev = await prisma.department.findFirstOrThrow();
    await prisma.user.create({
      data: {
        employeeCode: `R1V-${tag}`,
        fullName: 'Made Up Viewer',
        email: `r1v-${tag}@test.example.com`,
        departmentId: dev.id,
        roles: { create: [{ roleId: role.id }] },
      },
    });
    expect((await get('/reports', `R1V-${tag}`)).status).toBe(200);
    expect((await get('/reports/export', `R1V-${tag}`)).status).toBe(403);
  });

  it('is never cached by the browser', async () => {
    expect((await get('/reports')).headers['cache-control']).toBe('private, no-store');
  });
});

describe('reports: the Excel file', () => {
  it('one sheet per part, the same numbers, recorded in the audit log', async () => {
    const res = await get(`/reports/export?departmentId=${dept}&${MARCH}`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(
      /recruitment_report_\d{4}-\d{2}-\d{2}\.xlsx/,
    );
    const sheets = await readXlsxFile(res.body as Buffer);
    expect(sheets.map((s) => s.sheet)).toEqual([
      'Summary',
      'Departments',
      'Hiring funnel',
      'Where they stand',
      'Sources',
      'Not joining reasons',
      'Recruiters',
      'Referrals',
    ]);
    const summary = new Map(sheets[0]!.data.slice(1).map((row) => [row[0], row[1]]));
    expect(summary.get('From')).toBe('2025-03-01');
    expect(summary.get('Department')).toBe(`R1 ${tag}`);
    expect(summary.get('Requisitions raised')).toBe(5);
    expect(summary.get('Positions still open')).toBe(2);
    expect(summary.get('Application to joining: median days')).toBe(20);
    const funnel = sheets[2]!.data;
    expect(funnel[0]).toEqual(['Stage reached', 'Applications', '% of all applications']);
    expect(funnel[5]).toEqual(['Joined', 1, 14.3]);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'report.exported' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audit?.changes).toMatchObject({ filters: { departmentId: dept, from: '2025-03-01' } });
  });
});

describe('reports: the rules', () => {
  it('summarizeDays: median of an even count, nothing negative', () => {
    expect(summarizeDays([4, 1, 3, 2, -5])).toEqual({
      count: 4,
      median: 2.5,
      average: 2.5,
      fastest: 1,
      slowest: 4,
    });
  });

  it('requisitionStage: cancelled wins over everything; HR rejection is rejected', () => {
    expect(
      requisitionStage({
        managerStatus: 'APPROVED',
        hrStatus: 'APPROVED',
        recruitmentStatus: 'CANCELLED',
      }),
    ).toBe('CANCELLED');
    expect(
      requisitionStage({
        managerStatus: 'APPROVED',
        hrStatus: 'REJECTED',
        recruitmentStatus: 'NOT_STARTED',
      }),
    ).toBe('REJECTED');
    expect(
      requisitionStage({
        managerStatus: 'APPROVED',
        hrStatus: 'CLARIFICATION_REQUIRED',
        recruitmentStatus: 'NOT_STARTED',
      }),
    ).toBe('WITH_HR');
  });

  it('funnelStage: a scheduled interview means screened; a pending screening does not', () => {
    const empty = { screenings: [], interviews: [], decisions: [], joining: null };
    expect(
      funnelStage({ ...empty, finalDecision: 'IN_PROGRESS', screenings: [{ status: 'PENDING' }] }),
    ).toBe('APPLIED');
    expect(
      funnelStage({
        ...empty,
        finalDecision: 'IN_PROGRESS',
        interviews: [{ status: 'SCHEDULED', result: 'PENDING_FEEDBACK' }],
      }),
    ).toBe('SCREENED');
    expect(funnelStage({ ...empty, finalDecision: 'OFFER_RELEASED' })).toBe('OFFERED');
    expect(funnelStage({ ...empty, finalDecision: 'JOINED' })).toBe('JOINED');
  });
});
