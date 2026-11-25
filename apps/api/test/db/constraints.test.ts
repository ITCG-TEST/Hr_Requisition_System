/**
 * Level 3 — the DATABASE itself must refuse data that breaks business rules,
 * even if application code has a bug. Each test tries to break one rule.
 * Rule IDs refer to the SRS (BR-xxx) and docs/database/DATABASE_DESIGN.md.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  createFixtures,
  expectRejected,
  insertRow,
  insertSql,
  pool,
  requisitionColumns,
  withRollback,
  type Db,
  type Fixtures,
} from './helpers';

const CHECK = '23514';
const UNIQUE = '23505';
const RESTRICT = '23001';

afterAll(() => pool.end());

async function rejectRequisition(
  db: Db,
  f: Fixtures,
  overrides: Record<string, unknown>,
  constraint: string,
) {
  const { sql, params } = insertSql('requisitions', requisitionColumns(f, overrides));
  await expectRejected(db, sql, params, { code: CHECK, constraint });
}

/** An HR-approved requisition, ready for candidates. */
async function approvedRequisition(db: Db, f: Fixtures, overrides: Record<string, unknown> = {}) {
  return insertRow(
    db,
    'requisitions',
    requisitionColumns(f, {
      manager_status: 'APPROVED',
      hr_status: 'APPROVED',
      recruitment_status: 'APPROVED_FOR_RECRUITMENT',
      ...overrides,
    }),
  );
}

async function candidate(db: Db, f: Fixtures, name = 'Test Candidate') {
  return insertRow(db, 'candidates', {
    candidate_no: `CAN-TEST-${Math.random().toString(36).slice(2, 8)}`,
    full_name: name,
    source_id: f.sourceId,
    received_date: '2026-11-20',
    created_by: f.hrUserId,
    updated_at: new Date(),
  });
}

async function application(
  db: Db,
  f: Fixtures,
  requisitionId: string | null,
  extra: Record<string, unknown> = {},
) {
  return insertRow(db, 'candidate_requisitions', {
    candidate_id: await candidate(db, f),
    requisition_id: requisitionId,
    created_by: f.hrUserId,
    updated_at: new Date(),
    ...extra,
  });
}

// -----------------------------------------------------------------------------
describe('schema shape (matches approved design)', () => {
  it('has 40 tables, 23 enums, 8 append-only triggers and pg_trgm', async () => {
    const q = async (sql: string) => Number((await pool.query<{ n: string }>(sql)).rows[0]?.n);
    expect(
      await q(`SELECT count(*) n FROM information_schema.tables
               WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`),
    ).toBe(40);
    expect(
      await q(`SELECT count(*) n FROM pg_type t JOIN pg_namespace ns ON ns.oid = t.typnamespace
               WHERE ns.nspname = 'public' AND t.typtype = 'e'`),
    ).toBe(23);
    expect(await q(`SELECT count(*) n FROM pg_trigger WHERE tgname LIKE '%_append_only'`)).toBe(8);
    expect(await q(`SELECT count(*) n FROM pg_extension WHERE extname = 'pg_trgm'`)).toBe(1);
  });
});

// -----------------------------------------------------------------------------
describe('requisitions', () => {
  it('accepts a valid new requisition with the correct starting statuses', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const id = await insertRow(db, 'requisitions', requisitionColumns(f));
      const { rows } = await db.query(
        'SELECT manager_status, hr_status, recruitment_status, salary_currency, version FROM requisitions WHERE id = $1',
        [id],
      );
      expect(rows[0]).toEqual({
        manager_status: 'PENDING',
        hr_status: 'NOT_STARTED',
        recruitment_status: 'NOT_STARTED',
        salary_currency: 'INR',
        version: 1,
      });
    }));

  it('rejects zero vacancies', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { vacancy_count: 0 },
        'requisitions_vacancy_count_positive_chk',
      );
    }));

  it('rejects minimum experience greater than maximum', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { min_experience_years: 5, max_experience_years: 2 },
        'requisitions_experience_range_chk',
      );
    }));

  it('rejects a salary budget whose minimum exceeds its maximum', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { salary_budget_min: 900000, salary_budget_max: 500000 },
        'requisitions_salary_budget_range_chk',
      );
    }));

  it('rejects an invalid currency code', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { salary_currency: 'inr' },
        'requisitions_salary_currency_iso_chk',
      );
    }));

  it('BR-002: requester cannot be their own approving manager', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { manager_id: f.requesterId },
        'requisitions_manager_not_requester_chk',
      );
    }));

  it('BR-003: HR cannot approve before the manager has approved', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { manager_status: 'PENDING', hr_status: 'APPROVED' },
        'requisitions_hr_after_manager_chk',
      );
    }));

  it('BR-004: recruitment cannot start before HR approval', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { manager_status: 'APPROVED', hr_status: 'PENDING', recruitment_status: 'IN_PROGRESS' },
        'requisitions_recruitment_after_approvals_chk',
      );
    }));

  it('BR-004: a recruiter cannot be assigned before HR approval', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { manager_status: 'APPROVED', hr_status: 'PENDING', recruiter_id: f.hrUserId },
        'requisitions_recruiter_after_approvals_chk',
      );
    }));

  describe('question G: the requester may cancel until the manager decides', () => {
    const cancelled = {
      vacancy_count: 2,
      recruitment_status: 'CANCELLED',
      positions_cancelled: 2,
      cancellation_reason: 'No longer needed',
    };

    it.each(['PENDING', 'CHANGES_REQUESTED'])('allowed while the manager status is %s', (status) =>
      withRollback(async (db) => {
        const f = await createFixtures(db);
        await insertRow(
          db,
          'requisitions',
          requisitionColumns(f, { ...cancelled, manager_status: status }),
        );
      }),
    );

    it.each([
      ['the manager approved', { manager_status: 'APPROVED', hr_status: 'PENDING' }],
      ['the manager rejected', { manager_status: 'REJECTED' }],
      ['HR rejected', { manager_status: 'APPROVED', hr_status: 'REJECTED' }],
    ])('refused after %s', (_label, statuses) =>
      withRollback(async (db) => {
        const f = await createFixtures(db);
        await rejectRequisition(
          db,
          f,
          { ...cancelled, ...statuses },
          'requisitions_recruitment_after_approvals_chk',
        );
      }),
    );

    it('every position must be cancelled, with a reason', () =>
      withRollback(async (db) => {
        const f = await createFixtures(db);
        await rejectRequisition(
          db,
          f,
          { ...cancelled, positions_cancelled: 1 },
          'requisitions_recruitment_after_approvals_chk',
        );
        await rejectRequisition(
          db,
          f,
          { ...cancelled, cancellation_reason: ' ' },
          'requisitions_cancellation_reason_chk',
        );
      }));

    it.each(['IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CLOSED', 'APPROVED_FOR_RECRUITMENT'])(
      'BR-004 still refuses %s before HR approval',
      (status) =>
        withRollback(async (db) => {
          const f = await createFixtures(db);
          await rejectRequisition(
            db,
            f,
            { ...cancelled, recruitment_status: status },
            'requisitions_recruitment_after_approvals_chk',
          );
        }),
    );
  });

  it('BR-008: filled + cancelled positions cannot exceed vacancies', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const id = await approvedRequisition(db, f, { vacancy_count: 2 });
      await expectRejected(
        db,
        `UPDATE requisitions SET positions_filled = 2, positions_cancelled = 1, cancellation_reason = 'Budget cut' WHERE id = $1`,
        [id],
        { code: CHECK, constraint: 'requisitions_positions_within_vacancies_chk' },
      );
    }));

  it('BR-009: cancelled positions require a reason', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const id = await approvedRequisition(db, f);
      await expectRejected(
        db,
        'UPDATE requisitions SET positions_cancelled = 1 WHERE id = $1',
        [id],
        {
          code: CHECK,
          constraint: 'requisitions_cancellation_reason_chk',
        },
      );
    }));

  it('BR-009: cannot close while positions remain open; can close when all are filled/cancelled', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const id = await approvedRequisition(db, f, { vacancy_count: 2 });
      await expectRejected(
        db,
        `UPDATE requisitions SET recruitment_status = 'CLOSED', positions_filled = 1 WHERE id = $1`,
        [id],
        {
          code: CHECK,
          constraint: 'requisitions_close_only_when_complete_chk',
        },
      );
      const ok = await db.query(
        `UPDATE requisitions SET recruitment_status = 'CLOSED', positions_filled = 1, positions_cancelled = 1,
           cancellation_reason = 'Role merged' WHERE id = $1`,
        [id],
      );
      expect(ok.rowCount).toBe(1);
    }));

  it('BR-013: only HR-approved requisitions can be published', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      await rejectRequisition(
        db,
        f,
        { is_published: true },
        'requisitions_publish_after_approvals_chk',
      );
    }));
});

// -----------------------------------------------------------------------------
describe('requisition approvals', () => {
  const approval = (requisitionId: string, actorId: string, extra: Record<string, unknown>) =>
    insertSql('requisition_approvals', {
      requisition_id: requisitionId,
      actor_id: actorId,
      cycle: 1,
      ...extra,
    });

  it('BR-017: rejection requires remarks', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await insertRow(db, 'requisitions', requisitionColumns(f));
      const { sql, params } = approval(req, f.managerId, {
        stage: 'MANAGER',
        decision: 'REJECTED',
        remarks: '   ',
      });
      await expectRejected(db, sql, params, {
        code: CHECK,
        constraint: 'requisition_approvals_remarks_required_chk',
      });
    }));

  it('a manager-stage decision cannot be "clarification required" (HR-only)', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await insertRow(db, 'requisitions', requisitionColumns(f));
      const { sql, params } = approval(req, f.managerId, {
        stage: 'MANAGER',
        decision: 'CLARIFICATION_REQUIRED',
        remarks: 'x',
      });
      await expectRejected(db, sql, params, {
        code: CHECK,
        constraint: 'requisition_approvals_stage_decision_chk',
      });
    }));

  it('only one decision per stage per review cycle (double-click protection); a new cycle is allowed', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await insertRow(db, 'requisitions', requisitionColumns(f));
      const first = approval(req, f.managerId, {
        stage: 'MANAGER',
        decision: 'CHANGES_REQUESTED',
        remarks: 'Add skills',
      });
      await db.query(first.sql, first.params);
      const again = approval(req, f.managerId, { stage: 'MANAGER', decision: 'APPROVED' });
      await expectRejected(db, again.sql, again.params, {
        code: UNIQUE,
        constraint: 'requisition_approvals_requisition_id_stage_cycle_key',
      });
      const nextCycle = approval(req, f.managerId, {
        stage: 'MANAGER',
        decision: 'APPROVED',
        cycle: 2,
      });
      expect((await db.query(nextCycle.sql, nextCycle.params)).rowCount).toBe(1);
    }));
});

// -----------------------------------------------------------------------------
describe('candidates, applications, interviews and joining', () => {
  it('BR-011: an application without a requisition must be a legacy record', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const { sql, params } = insertSql('candidate_requisitions', {
        candidate_id: await candidate(db, f),
        requisition_id: null,
        created_by: f.hrUserId,
        updated_at: new Date(),
      });
      await expectRejected(db, sql, params, {
        code: CHECK,
        constraint: 'candidate_requisitions_requisition_or_legacy_chk',
      });
      expect(
        await application(db, f, null, { is_legacy: true, legacy_job_role: 'Tester' }),
      ).toBeTruthy();
    }));

  it('BR-006: a candidate links to many requisitions, but to the same one only once', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const reqA = await approvedRequisition(db, f);
      const reqB = await approvedRequisition(db, f);
      const cand = await candidate(db, f);
      const link = (req: string) =>
        insertSql('candidate_requisitions', {
          candidate_id: cand,
          requisition_id: req,
          created_by: f.hrUserId,
          updated_at: new Date(),
        });
      await db.query(link(reqA).sql, link(reqA).params);
      await db.query(link(reqB).sql, link(reqB).params);
      await expectRejected(db, link(reqA).sql, link(reqA).params, {
        code: UNIQUE,
        constraint: 'candidate_requisitions_candidate_id_requisition_id_key',
      });
    }));

  it('rejects negative expected salary', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const id = await candidate(db, f);
      await expectRejected(db, 'UPDATE candidates SET expected_salary = -1 WHERE id = $1', [id], {
        code: CHECK,
        constraint: 'candidates_salaries_non_negative_chk',
      });
    }));

  it('interviews need an interviewer (system user or external name); round numbers are unique per application', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const app = await application(db, f, await approvedRequisition(db, f));
      const interview = (round: number, extra: Record<string, unknown>) =>
        insertSql('interviews', {
          application_id: app,
          round_number: round,
          created_by: f.hrUserId,
          updated_at: new Date(),
          ...extra,
        });

      const none = interview(1, {});
      await expectRejected(db, none.sql, none.params, {
        code: CHECK,
        constraint: 'interviews_interviewer_required_chk',
      });

      const external = interview(1, {
        external_interviewer_name: 'Panel Expert',
        external_interviewer_email: 'panel@example.com',
      });
      await db.query(external.sql, external.params);
      const round2 = interview(2, { interviewer_id: f.managerId });
      await db.query(round2.sql, round2.params);
      const round4 = interview(4, { interviewer_id: f.managerId }); // FR-CAN-012: no 3-round limit
      await db.query(round4.sql, round4.params);

      const duplicate = interview(2, { interviewer_id: f.hrUserId });
      await expectRejected(db, duplicate.sql, duplicate.params, {
        code: UNIQUE,
        constraint: 'interviews_application_id_round_number_key',
      });
    }));

  it('FR-CAN-023/024: JOINED needs a joining date; NOT_JOINED needs reason and remarks', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const app = await application(db, f, await approvedRequisition(db, f));
      const joining = (extra: Record<string, unknown>) =>
        insertSql('candidate_joinings', {
          application_id: app,
          recorded_by: f.hrUserId,
          updated_at: new Date(),
          ...extra,
        });

      const noDate = joining({ status: 'JOINED' });
      await expectRejected(db, noDate.sql, noDate.params, {
        code: CHECK,
        constraint: 'candidate_joinings_outcome_details_chk',
      });
      const noRemarks = joining({ status: 'NOT_JOINED', non_joining_reason_id: f.reasonId });
      await expectRejected(db, noRemarks.sql, noRemarks.params, {
        code: CHECK,
        constraint: 'candidate_joinings_outcome_details_chk',
      });
      const ok = joining({
        status: 'NOT_JOINED',
        non_joining_reason_id: f.reasonId,
        remarks: 'Accepted counter-offer',
      });
      expect((await db.query(ok.sql, ok.params)).rowCount).toBe(1);
    }));
});

// -----------------------------------------------------------------------------
describe('referrals', () => {
  const referral = (f: Fixtures, extra: Record<string, unknown>) =>
    insertSql('referrals', {
      referral_no: `REF-TEST-${Math.random().toString(36).slice(2, 8)}`,
      referrer_id: f.requesterId,
      candidate_name: 'Referred Person',
      consent_given: true,
      consent_text_version: 'v1',
      consent_text: 'I confirm that I have permission from the candidate.',
      consent_at: new Date(),
      updated_at: new Date(),
      ...extra,
    });

  it('BR-013: an active-vacancy referral must name a requisition', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const { sql, params } = referral(f, { category: 'ACTIVE_VACANCY' });
      await expectRejected(db, sql, params, {
        code: CHECK,
        constraint: 'referrals_category_requisition_chk',
      });
    }));

  it('BR-014: a general referral must NOT name a requisition, and is accepted without one', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await approvedRequisition(db, f);
      const withReq = referral(f, { category: 'GENERAL', requisition_id: req });
      await expectRejected(db, withReq.sql, withReq.params, {
        code: CHECK,
        constraint: 'referrals_category_requisition_chk',
      });
      const general = referral(f, { category: 'GENERAL' });
      expect((await db.query(general.sql, general.params)).rowCount).toBe(1);
    }));

  it('HR can link a general referral to a requisition; its category never changes', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await approvedRequisition(db, f);
      const linked = referral(f, { category: 'GENERAL', linked_requisition_id: req });
      const id = (await db.query<{ id: string }>(linked.sql, linked.params)).rows[0]?.id;
      const { rows } = await db.query(
        'SELECT category, requisition_id, version FROM referrals WHERE id = $1',
        [id],
      );
      expect(rows[0]).toEqual({ category: 'GENERAL', requisition_id: null, version: 1 });

      const both = referral(f, {
        category: 'ACTIVE_VACANCY',
        requisition_id: req,
        linked_requisition_id: req,
      });
      await expectRejected(db, both.sql, both.params, {
        code: CHECK,
        constraint: 'referrals_linked_requisition_general_chk',
      });
      await expectRejected(db, 'DELETE FROM requisitions WHERE id = $1', [req], { code: '23503' });
    }));

  it('several preferred locations, each once; removed with the referral', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const { sql, params } = referral(f, { category: 'GENERAL' });
      const id = (await db.query<{ id: string }>(sql, params)).rows[0]?.id;
      const other = await insertRow(db, 'locations', {
        code: 'T_LOCATION_2',
        name: 'Test second location',
        updated_at: new Date(),
      });
      const add =
        'INSERT INTO referral_preferred_locations (referral_id, location_id) VALUES ($1, $2)';
      await db.query(add, [id, f.locationId]);
      await db.query(add, [id, other]);
      await expectRejected(db, add, [id, other], { code: '23505' });
      await expectRejected(db, 'DELETE FROM locations WHERE id = $1', [other], { code: '23503' });
      await db.query('DELETE FROM referrals WHERE id = $1', [id]);
      const left = await db.query(
        'SELECT 1 FROM referral_preferred_locations WHERE referral_id = $1',
        [id],
      );
      expect(left.rowCount).toBe(0);
    }));

  it('the consent wording is stored and cannot be blank or missing', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const blank = referral(f, { category: 'GENERAL', consent_text: '  ' });
      await expectRejected(db, blank.sql, blank.params, {
        code: CHECK,
        constraint: 'referrals_consent_text_not_blank_chk',
      });
      const missing = referral(f, { category: 'GENERAL', consent_text: null });
      await expectRejected(db, missing.sql, missing.params, { code: '23502' });
    }));

  it('the version starts at 1 and stays positive', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const { sql, params } = referral(f, { category: 'GENERAL', version: 0 });
      await expectRejected(db, sql, params, {
        code: CHECK,
        constraint: 'referrals_version_positive_chk',
      });
    }));

  it('BR-015: consent is mandatory', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const { sql, params } = referral(f, { category: 'GENERAL', consent_given: false });
      await expectRejected(db, sql, params, {
        code: CHECK,
        constraint: 'referrals_consent_required_chk',
      });
    }));
});

// -----------------------------------------------------------------------------
describe('documents (CR-001 / D-006)', () => {
  const doc = (
    f: Fixtures,
    owner: Record<string, unknown>,
    name = 'heleepatel_softwareengineer.pdf',
  ) =>
    insertSql('documents', {
      document_type: 'REQUISITION_ATTACHMENT',
      storage_provider: 'LOCAL',
      storage_item_id: `item-${Math.random()}`,
      storage_folder: 'Requisitions/HR-TEST',
      stored_file_name: name,
      original_file_name: 'JD final.pdf',
      mime_type: 'application/pdf',
      size_bytes: 1024,
      sha256: 'a'.repeat(64),
      uploaded_by: f.requesterId,
      updated_at: new Date(),
      ...owner,
    });

  it('a document belongs to exactly one record', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await approvedRequisition(db, f);
      const cand = await candidate(db, f);
      const none = doc(f, {});
      await expectRejected(db, none.sql, none.params, {
        code: CHECK,
        constraint: 'documents_exactly_one_owner_chk',
      });
      const two = doc(f, { requisition_id: req, candidate_id: cand });
      await expectRejected(db, two.sql, two.params, {
        code: CHECK,
        constraint: 'documents_exactly_one_owner_chk',
      });
    }));

  it('D-006: two files cannot have the same name in one folder (the _2 suffix is then required)', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await approvedRequisition(db, f);
      const first = doc(f, { requisition_id: req });
      await db.query(first.sql, first.params);
      const clash = doc(f, { requisition_id: req });
      await expectRejected(db, clash.sql, clash.params, {
        code: UNIQUE,
        constraint: 'documents_storage_folder_stored_file_name_key',
      });
      const suffixed = doc(f, { requisition_id: req }, 'heleepatel_softwareengineer_2.pdf');
      expect((await db.query(suffixed.sql, suffixed.params)).rowCount).toBe(1);
    }));
});

// -----------------------------------------------------------------------------
describe('append-only history (SEC-012)', () => {
  it('audit log entries cannot be updated or deleted', () =>
    withRollback(async (db) => {
      const id = await insertRow(db, 'audit_logs', { action: 'TEST.ACTION', entity_type: 'test' });
      await expectRejected(db, `UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1`, [id], {
        code: RESTRICT,
        message: /append-only: UPDATE/,
      });
      await expectRejected(db, 'DELETE FROM audit_logs WHERE id = $1', [id], {
        code: RESTRICT,
        message: /append-only: DELETE/,
      });
    }));

  it('approval decisions cannot be rewritten', () =>
    withRollback(async (db) => {
      const f = await createFixtures(db);
      const req = await insertRow(db, 'requisitions', requisitionColumns(f));
      const id = await insertRow(db, 'requisition_approvals', {
        requisition_id: req,
        stage: 'MANAGER',
        cycle: 1,
        decision: 'REJECTED',
        remarks: 'Not budgeted',
        actor_id: f.managerId,
      });
      await expectRejected(
        db,
        `UPDATE requisition_approvals SET decision = 'APPROVED' WHERE id = $1`,
        [id],
        {
          code: RESTRICT,
          message: /append-only/,
        },
      );
    }));
});

// -----------------------------------------------------------------------------
describe('FR-REQ-006: concurrency-safe ID counter', () => {
  it('gives 25 simultaneous requests 25 different consecutive numbers', async () => {
    const prefix = 'TEST';
    const year = 2999; // a year real data never uses
    await pool.query('DELETE FROM id_counters WHERE prefix = $1 AND year = $2', [prefix, year]);
    try {
      const next = () =>
        pool
          .query<{ last_value: number }>(
            `INSERT INTO id_counters (prefix, year, last_value) VALUES ($1, $2, 1)
             ON CONFLICT (prefix, year) DO UPDATE SET last_value = id_counters.last_value + 1
             RETURNING last_value`,
            [prefix, year],
          )
          .then((r) => r.rows[0]?.last_value);
      const values = await Promise.all(Array.from({ length: 25 }, next));
      expect([...values].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(
        Array.from({ length: 25 }, (_, i) => i + 1),
      );
    } finally {
      await pool.query('DELETE FROM id_counters WHERE prefix = $1 AND year = $2', [prefix, year]);
    }
  });
});
