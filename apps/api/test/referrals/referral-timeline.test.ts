/** R7 — referral timeline: stage dates, closed date and result, days (test database). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  HrReferralDetail,
  MyReferralDetail,
  Page,
  ReferralInput,
  ReferralTimelineItem,
} from '@hr/shared';
import { timelineOf } from '../../src/referrals/referral-timeline';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });
const EMPLOYEE = 'DEV-0004';
const HR = 'DEV-0002';
const ADMIN = 'DEV-0001';
const TZ = 'Asia/Kolkata';

// ---------------------------------------------------------------------------
describe('working out a timeline', () => {
  const at = (iso: string) => new Date(iso);
  it('first date of each stage, the close with its stage, days in company time; notes ignored', () => {
    const t = timelineOf(
      at('2026-11-01T20:00:00Z'), // 2 Nov 01:30 in India
      [
        { fromStatus: null, toStatus: 'SUBMITTED', changedAt: at('2026-11-01T20:00:00Z') },
        { fromStatus: 'SUBMITTED', toStatus: 'HR_REVIEW', changedAt: at('2026-11-02T05:00:00Z') },
        // A note: the status stays; not a step.
        { fromStatus: 'HR_REVIEW', toStatus: 'HR_REVIEW', changedAt: at('2026-11-03T05:00:00Z') },
        {
          fromStatus: 'HR_REVIEW',
          toStatus: 'SHORTLISTED',
          changedAt: at('2026-11-04T05:00:00Z'),
        },
        { fromStatus: 'SHORTLISTED', toStatus: 'REJECTED', changedAt: at('2026-11-05T19:00:00Z') },
      ],
      at('2026-12-01T00:00:00Z'),
      TZ,
    );
    expect(t.stages).toEqual({
      SUBMITTED: '2026-11-01T20:00:00.000Z',
      HR_REVIEW: '2026-11-02T05:00:00.000Z',
      SHORTLISTED: '2026-11-04T05:00:00.000Z',
      INTERVIEW: null,
      SELECTED: null,
    });
    // 5 Nov 19:00 UTC is already 6 Nov in India: 2 Nov → 6 Nov.
    expect(t.closed).toEqual({
      at: '2026-11-05T19:00:00.000Z',
      result: 'REJECTED',
      atStage: 'SHORTLISTED',
    });
    expect(t.days).toBe(4);
  });

  it('open: days until today; joined counts as hired', () => {
    const open = timelineOf(at('2026-11-28T06:00:00Z'), [], at('2026-12-03T06:00:00Z'), TZ);
    expect(open).toMatchObject({ closed: null, days: 5 });
    const hired = timelineOf(
      at('2026-11-01T06:00:00Z'),
      [{ fromStatus: 'SELECTED', toStatus: 'JOINED', changedAt: at('2026-11-01T07:00:00Z') }],
      at('2026-12-03T06:00:00Z'),
      TZ,
    );
    expect(hired).toMatchObject({ closed: { result: 'HIRED', atStage: 'SELECTED' }, days: 0 });
  });
});

// ---------------------------------------------------------------------------
let domain: string;
let location: string;
beforeAll(async () => {
  domain = (await prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } })).id;
  location = (await prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } })).id;
});

let n = 0;
async function refer(name: string) {
  const data: ReferralInput = {
    category: 'GENERAL',
    candidateName: name,
    phone: `96${String(30_000_000 + ++n)}`,
    email: `timeline${n}.${randomUUID().slice(0, 6)}@example.com`,
    domainId: domain,
    currentDesignation: 'Tester',
    experienceYears: 2,
    preferredLocationIds: [location],
    skills: ['SQL'],
    consent: true,
    consentVersion: 'v1',
    confirmDuplicate: true,
  };
  const res = await request(app)
    .post('/api/v1/referrals')
    .set(as(EMPLOYEE))
    .field('data', JSON.stringify(data))
    .attach('resume', Buffer.from('%PDF-1.7 cv'), {
      filename: 'cv.pdf',
      contentType: 'application/pdf',
    });
  expect(res.status).toBe(201);
  return res.body.data as MyReferralDetail;
}
async function move(id: string, ...statuses: string[]) {
  let r = (await request(app).get(`/api/v1/referrals/manage/${id}`).set(as(HR))).body
    .data as HrReferralDetail;
  for (const status of statuses) {
    const res = await request(app)
      .post(`/api/v1/referrals/manage/${id}/status`)
      .set(as(HR))
      .send({ status, remarks: 'r', version: r.version });
    expect(res.status).toBe(200);
    r = res.body.data as HrReferralDetail;
  }
  return r;
}
const timeline = (query: string, code = HR) =>
  request(app).get(`/api/v1/referrals/timeline?${query}`).set(as(code));
const items = async (query: string, code = HR) => {
  const res = await timeline(query, code);
  expect(res.status).toBe(200);
  return (res.body.data as Page<ReferralTimelineItem>).items;
};
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, dateStyle: 'short' }).format(new Date());

describe('the timeline list', () => {
  it('shows each stage date, the closed date and result, and the days taken', async () => {
    const tag = randomUUID().slice(0, 6);
    const hired = await refer(`Hired ${tag}`);
    const rejected = await refer(`Rejected ${tag}`);
    const open = await refer(`Open ${tag}`);
    await move(hired.id, 'HR_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'JOINED');
    await move(rejected.id, 'HR_REVIEW', 'REJECTED');
    await move(open.id, 'HR_REVIEW');

    const all = await items(`search=${tag}&sort=oldest`);
    expect(all.map((i) => i.candidateName)).toEqual([
      `Hired ${tag}`,
      `Rejected ${tag}`,
      `Open ${tag}`,
    ]);
    const [h, r, o] = all;
    expect(Object.values(h!.timeline.stages).every(Boolean)).toBe(true);
    expect(h!.timeline.closed).toMatchObject({ result: 'HIRED', atStage: 'SELECTED' });
    expect(h!.timeline.days).toBe(0);
    expect(r!.timeline.stages).toMatchObject({ HR_REVIEW: expect.any(String), SHORTLISTED: null });
    expect(r!.timeline.closed).toMatchObject({ result: 'REJECTED', atStage: 'HR_REVIEW' });
    expect(o!.timeline.closed).toBeNull();
    // Never contact details: Admin sees this list too.
    expect(Object.keys(o!).sort()).toEqual(
      [
        'id',
        'referralNo',
        'candidateName',
        'position',
        'requestNo',
        'category',
        'status',
        'referrerName',
        'timeline',
      ].sort(),
    );

    expect((await items(`search=${tag}&state=open`)).map((i) => i.id)).toEqual([open.id]);
    expect((await items(`search=${tag}&state=closed&sort=oldest`)).map((i) => i.id)).toEqual([
      hired.id,
      rejected.id,
    ]);
    expect((await items(`search=${tag}&result=HIRED`)).map((i) => i.id)).toEqual([hired.id]);
    expect((await items(`search=${tag}&closedFrom=${today()}&closedTo=${today()}`)).length).toBe(2);
    expect((await items(`search=${tag}&closedTo=2020-01-01`)).length).toBe(0);
    // Search by the referral ID; phone and email are not searched.
    expect((await items(`search=${hired.referralNo}`)).map((i) => i.id)).toEqual([hired.id]);

    // The HR referral page carries the same timeline.
    const detail = (await request(app).get(`/api/v1/referrals/manage/${rejected.id}`).set(as(HR)))
      .body.data as HrReferralDetail;
    expect(detail.timeline).toEqual(r!.timeline);
  });

  it('refuses wrong dates', async () => {
    expect((await timeline('closedFrom=2026-12-02&closedTo=2026-12-01')).status).toBe(400);
    expect((await timeline('closedFrom=yesterday')).status).toBe(400);
    expect((await timeline('result=MAYBE')).status).toBe(400);
  });
});

describe('who may see it', () => {
  it('Admin reads the timeline but cannot export or open a referral; employees see nothing', async () => {
    const r = await refer(`Admin View ${randomUUID().slice(0, 6)}`);
    const seen = await items(`search=${r.referralNo}`, ADMIN);
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain(r.email);
    expect(
      (await request(app).get(`/api/v1/referrals/timeline/export`).set(as(ADMIN))).status,
    ).toBe(403);
    expect((await request(app).get(`/api/v1/referrals/manage/${r.id}`).set(as(ADMIN))).status).toBe(
      403,
    );
    for (const code of [EMPLOYEE, 'DEV-0003']) {
      expect((await timeline('', code)).status).toBe(403);
    }
  });

  it('HR exports the filtered list to Excel; recorded', async () => {
    const tag = randomUUID().slice(0, 6);
    const r = await refer(`Export ${tag}`);
    await move(r.id, 'HR_REVIEW', 'WITHDRAWN');
    const res = await request(app)
      .get(`/api/v1/referrals/timeline/export?search=${tag}`)
      .set(as(HR))
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (c: Buffer) => chunks.push(c));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(/referral_timeline_\d{4}-\d{2}-\d{2}\.xlsx/);
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'referral.timeline_exported' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audit.changes).toMatchObject({ rows: 1, filters: { search: tag } });
  });
});
