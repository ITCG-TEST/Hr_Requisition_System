/** Module 2, D1 — import, old records (every test is rolled back). */
import { afterAll, describe, expect, it } from 'vitest';
import {
  createFixtures,
  expectRejected,
  insertRow,
  insertSql,
  pool,
  withRollback,
  type Db,
} from './helpers';

afterAll(() => pool.end());

const now = () => new Date();

async function setup(db: Db) {
  const f = await createFixtures(db);
  const batchId = await insertRow(db, 'import_batches', {
    original_file_name: 'old.xlsx',
    file_size_bytes: 10,
    file_sha256: 'a'.repeat(64),
    uploaded_by: f.hrUserId,
    updated_at: now(),
  });
  const candidateId = await insertRow(db, 'candidates', candidateColumns(f));
  const applicationId = await insertRow(db, 'candidate_requisitions', {
    candidate_id: candidateId,
    is_legacy: true,
    created_by: f.hrUserId,
    updated_at: now(),
  });
  let rowNumber = 0;
  const row = (extra: object = {}) => ({
    batch_id: batchId,
    row_number: ++rowNumber,
    source_data: '[]',
    updated_at: now(),
    ...extra,
  });
  const decided = { verified_by: f.hrUserId, verified_at: now() };
  return { f, batchId, candidateId, applicationId, row, decided };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const candidateColumns = (f: { sourceId: string; hrUserId: string }, extra: object = {}) => ({
  candidate_no: `CAN-T-${Math.random().toString(36).slice(2, 8)}`,
  full_name: 'Old Person',
  source_id: f.sourceId,
  received_date: '2020-01-01',
  created_by: f.hrUserId,
  updated_at: now(),
  ...extra,
});

async function refused(db: Db, table: string, columns: object, constraint: string) {
  const { sql, params } = insertSql(table, columns as Record<string, unknown>);
  await expectRejected(db, sql, params, { code: '23514', constraint });
}
const accept = (title: string, table: string, columns: (s: Setup) => object) =>
  it(`accepts ${title}`, () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await insertRow(db, table, columns(s) as Record<string, unknown>);
    }));
const refuse = (title: string, table: string, columns: (s: Setup) => object, constraint: string) =>
  it(`refuses ${title}`, () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await refused(db, table, columns(s), `${table}_${constraint}_chk`);
    }));

// ---------------------------------------------------------------------------
describe('import rows', () => {
  it('start pending, as a new candidate, at version 1', () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const id = await insertRow(db, 'import_records', s.row());
      const { rows } = await db.query(
        'SELECT verification_status, row_action, version FROM import_records WHERE id = $1',
        [id],
      );
      expect(rows[0]).toEqual({ verification_status: 'PENDING', row_action: 'CREATE', version: 1 });
    }));

  const R = 'import_records';
  accept('a row to link to a chosen candidate', R, (s) =>
    s.row({ row_action: 'LINK', link_candidate_id: s.candidateId }),
  );
  refuse('a link without a candidate', R, (s) => s.row({ row_action: 'LINK' }), 'link');
  refuse(
    'a candidate to link without LINK',
    R,
    (s) => s.row({ link_candidate_id: s.candidateId }),
    'link',
  );
  accept('a skipped row', R, (s) => s.row({ row_action: 'SKIP' }));
  refuse(
    'a skipped row that was approved',
    R,
    (s) =>
      s.row({
        row_action: 'SKIP',
        verification_status: 'APPROVED',
        resulting_candidate_id: s.candidateId,
        ...s.decided,
      }),
    'skip',
  );
  for (const status of ['APPROVED', 'DUPLICATE_LINKED']) {
    accept(`${status} with the candidate, who and when`, R, (s) =>
      s.row({ verification_status: status, resulting_candidate_id: s.candidateId, ...s.decided }),
    );
    refuse(
      `${status} without a candidate`,
      R,
      (s) => s.row({ verification_status: status, ...s.decided }),
      'result',
    );
    refuse(
      `${status} without who and when`,
      R,
      (s) => s.row({ verification_status: status, resulting_candidate_id: s.candidateId }),
      'decided',
    );
  }
  refuse(
    'a candidate before verification (decision J)',
    R,
    (s) => s.row({ resulting_candidate_id: s.candidateId }),
    'result',
  );
  refuse(
    'a pending row that was verified by someone',
    R,
    (s) => s.row({ ...s.decided }),
    'decided',
  );
  accept('a rejection with a reason', R, (s) =>
    s.row({ verification_status: 'REJECTED', verification_remarks: 'Wrong person', ...s.decided }),
  );
  for (const remarks of [null, '   ']) {
    refuse(
      `a rejection with the reason ${JSON.stringify(remarks)}`,
      R,
      (s) =>
        s.row({ verification_status: 'REJECTED', verification_remarks: remarks, ...s.decided }),
      'rejected_remarks',
    );
  }
  refuse('version 0', R, (s) => s.row({ version: 0 }), 'version_positive');

  it.each(['link_candidate_id', 'resulting_candidate_id'])(
    'a candidate used in %s cannot be deleted',
    (column) =>
      withRollback(async (db) => {
        const s = await setup(db);
        const candidateId = await insertRow(db, 'candidates', candidateColumns(s.f));
        await insertRow(
          db,
          R,
          s.row(
            column === 'link_candidate_id'
              ? { row_action: 'LINK', link_candidate_id: candidateId }
              : {
                  verification_status: 'APPROVED',
                  resulting_candidate_id: candidateId,
                  ...s.decided,
                },
          ),
        );
        await expectRejected(db, 'DELETE FROM candidates WHERE id = $1', [candidateId], {
          code: '23503',
          constraint: `import_records_${column}_fkey`,
        });
      }),
  );
});

// ---------------------------------------------------------------------------
describe('verification history', () => {
  it('needs the previous and the new status, and cannot be changed', () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const columns = {
        import_record_id: await insertRow(db, 'import_records', s.row()),
        decision: 'DUPLICATE_LINKED',
        actor_id: s.f.hrUserId,
      };
      const { sql, params } = insertSql('import_verification_history', columns);
      await expectRejected(db, sql, params, { code: '23502' });
      const id = await insertRow(db, 'import_verification_history', {
        ...columns,
        previous_status: 'PENDING',
        new_status: 'DUPLICATE_LINKED',
      });
      await expectRejected(
        db,
        "UPDATE import_verification_history SET new_status = 'REJECTED' WHERE id = $1",
        [id],
        { code: '23001', message: /append-only/ },
      );
    }));
});

// ---------------------------------------------------------------------------
describe('import files', () => {
  const batch = (s: Setup, extra: object = {}) => ({
    original_file_name: 'x.csv',
    file_size_bytes: 1,
    file_sha256: 'b'.repeat(64),
    uploaded_by: s.f.hrUserId,
    updated_at: now(),
    ...extra,
  });
  const B = 'import_batches';
  accept('a confirmed file with who and when', B, (s) =>
    batch(s, { status: 'IMPORTED', confirmed_by: s.f.hrUserId, confirmed_at: now() }),
  );
  refuse(
    'a confirmed file without who',
    B,
    (s) => batch(s, { status: 'IMPORTED', confirmed_at: now() }),
    'confirmed',
  );
  refuse(
    'who and when on a file that is not confirmed',
    B,
    (s) => batch(s, { confirmed_by: s.f.hrUserId, confirmed_at: now() }),
    'confirmed',
  );
  refuse('version 0', B, (s) => batch(s, { version: 0 }), 'version_positive');
});

// ---------------------------------------------------------------------------
describe('candidates', () => {
  const C = 'candidates';
  accept('an imported candidate without a received date', C, (s) =>
    candidateColumns(s.f, { origin: 'IMPORT', received_date: null }),
  );
  for (const origin of ['DIRECT', 'REFERRAL']) {
    refuse(
      `a ${origin} candidate without a received date`,
      C,
      (s) => candidateColumns(s.f, { origin, received_date: null }),
      'received_date',
    );
  }
  for (const salary of ['current_salary', 'expected_salary']) {
    accept(`a ${salary} per month`, C, (s) =>
      candidateColumns(s.f, { [salary]: 20000, salary_period: 'MONTH' }),
    );
    refuse(
      `a ${salary} without saying per month or per year`,
      C,
      (s) => candidateColumns(s.f, { [salary]: 20000 }),
      'salary_period',
    );
  }
  refuse('version 0', C, (s) => candidateColumns(s.f, { version: 0 }), 'version_positive');
});

// ---------------------------------------------------------------------------
describe('old records', () => {
  const application = (s: Setup, extra: object) => ({
    candidate_id: s.candidateId,
    created_by: s.f.hrUserId,
    updated_at: now(),
    ...extra,
  });
  const A = 'candidate_requisitions';
  accept('an old application with a recruiter as text and no recorded decision', A, (s) =>
    application(s, {
      is_legacy: true,
      legacy_job_role: 'Tester',
      legacy_recruiter_name: 'Someone',
      final_decision: 'NOT_RECORDED',
    }),
  );

  const joining = (s: Setup, extra: object) => ({
    application_id: s.applicationId,
    recorded_by: s.f.hrUserId,
    updated_at: now(),
    ...extra,
  });
  const J = 'candidate_joinings';
  accept('joined with a date', J, (s) =>
    joining(s, { status: 'JOINED', joining_date: '2020-01-01' }),
  );
  accept('joined, date unknown', J, (s) => joining(s, { status: 'JOINED', date_unknown: true }));
  refuse('joined without either', J, (s) => joining(s, { status: 'JOINED' }), 'outcome_details');
  refuse(
    'joined with a date that is also unknown',
    J,
    (s) => joining(s, { status: 'JOINED', joining_date: '2020-01-01', date_unknown: true }),
    'outcome_details',
  );
  refuse(
    'not joined with an unknown date',
    J,
    (s) =>
      joining(s, {
        status: 'NOT_JOINED',
        non_joining_reason_id: s.f.reasonId,
        remarks: 'x',
        date_unknown: true,
      }),
    'outcome_details',
  );

  const interview = (s: Setup, extra: object) => ({
    application_id: s.applicationId,
    round_number: 1,
    created_by: s.f.hrUserId,
    updated_at: now(),
    ...extra,
  });
  const I = 'interviews';
  accept('an old interview without an interviewer or date', I, (s) =>
    interview(s, { is_legacy: true }),
  );
  accept('an old interview with a date but no time', I, (s) =>
    interview(s, { is_legacy: true, scheduled_at: now(), time_unknown: true }),
  );
  refuse(
    'a new interview without an interviewer',
    I,
    (s) => interview(s, {}),
    'interviewer_required',
  );
  refuse(
    'a new interview with an unknown time',
    I,
    (s) =>
      interview(s, {
        external_interviewer_name: 'Someone',
        scheduled_at: now(),
        time_unknown: true,
      }),
    'time_unknown',
  );
  refuse(
    'an unknown time without a date',
    I,
    (s) => interview(s, { is_legacy: true, time_unknown: true }),
    'time_unknown',
  );

  accept('an old follow-up with only a date', 'follow_ups', (s) => ({
    application_id: s.applicationId,
    contacted_at: now(),
    contacted_by_name: 'Someone',
    time_unknown: true,
    updated_at: now(),
  }));

  it('"not recorded" and a recruiter as text are refused on a new application', () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO requisitions (request_no, requester_id, department_id, manager_id, requisition_date,
           job_role_id, location_id, domain_id, employment_type_id, hiring_type, priority, vacancy_count,
           min_experience_years, max_experience_years, reason_for_hiring, job_description, required_skills, updated_at)
         VALUES ('HR-T-M2', $1, $2, $3, '2026-11-20', $4, $5, $6, $7, 'NEW_POSITION', 'LOW', 1, 1, 2, 'x', 'x',
           ARRAY['x'], now()) RETURNING id`,
        [
          s.f.requesterId,
          s.f.departmentId,
          s.f.managerId,
          s.f.designationId,
          s.f.locationId,
          s.f.domainId,
          s.f.employmentTypeId,
        ],
      );
      for (const extra of [
        { final_decision: 'NOT_RECORDED' },
        { legacy_recruiter_name: 'Someone' },
      ]) {
        await refused(
          db,
          A,
          application(s, { requisition_id: rows[0]?.id, ...extra }),
          'candidate_requisitions_legacy_fields_chk',
        );
      }
    }));
});
