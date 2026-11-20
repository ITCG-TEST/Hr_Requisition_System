/**
 * Helpers for database-level tests.
 *
 * Every test runs inside a transaction that is ROLLED BACK at the end, so tests
 * never leave data behind and never touch the seeded rows.
 */
import pg from 'pg';
import { expect } from 'vitest';

export const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'], max: 10 });

export type Db = pg.PoolClient;

/** Run `fn` in a transaction that is always rolled back. */
export async function withRollback(fn: (db: Db) => Promise<void>): Promise<void> {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await fn(db);
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
}

/**
 * Expect a statement to be rejected by PostgreSQL.
 * A SAVEPOINT lets the surrounding transaction continue after the expected error.
 *   code 23514 = check_violation, 23505 = unique_violation, 23001 = restrict_violation
 */
export async function expectRejected(
  db: Db,
  sql: string,
  params: unknown[],
  expected: { code: string; constraint?: string; message?: RegExp },
): Promise<void> {
  await db.query('SAVEPOINT expect_rejected');
  let error: (Error & { code?: string; constraint?: string }) | undefined;
  try {
    await db.query(sql, params);
  } catch (err) {
    error = err as Error & { code?: string; constraint?: string };
  }
  await db.query('ROLLBACK TO SAVEPOINT expect_rejected');
  expect(error, `expected PostgreSQL to reject: ${sql}`).toBeDefined();
  expect(error?.code).toBe(expected.code);
  if (expected.constraint) expect(error?.constraint).toBe(expected.constraint);
  if (expected.message) expect(error?.message).toMatch(expected.message);
}

async function insertId(db: Db, sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await db.query<{ id: string }>(sql, params);
  const id = rows[0]?.id;
  if (!id) throw new Error(`No id returned from: ${sql}`);
  return id;
}

export type Fixtures = Awaited<ReturnType<typeof createFixtures>>;

/** Minimal reference rows for one test (inside its rolled-back transaction). */
export async function createFixtures(db: Db) {
  const master = (table: string, code: string) =>
    insertId(
      db,
      `INSERT INTO ${table} (code, name, updated_at) VALUES ($1, $2, now()) RETURNING id`,
      [code, `Test ${code}`],
    );

  const departmentId = await master('departments', 'T-DEPT');
  const designationId = await master('designations', 'T_DESIGNATION');
  const locationId = await master('locations', 'T_LOCATION');
  const domainId = await master('domains', 'T_DOMAIN');
  const employmentTypeId = await master('employment_types', 'T_EMPLOYMENT');
  const sourceId = await master('candidate_sources', 'T_SOURCE');
  const reasonId = await master('non_joining_reasons', 'T_REASON');

  const user = (code: string, managerId: string | null = null) =>
    insertId(
      db,
      `INSERT INTO users (employee_code, full_name, email, department_id, designation_id, manager_id, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now()) RETURNING id`,
      [
        code,
        `Test ${code}`,
        `${code.toLowerCase()}@test.example.com`,
        departmentId,
        designationId,
        managerId,
      ],
    );
  const managerId = await user('T-MANAGER');
  const requesterId = await user('T-REQUESTER', managerId);
  const hrUserId = await user('T-HR');

  return {
    departmentId,
    designationId,
    locationId,
    domainId,
    employmentTypeId,
    sourceId,
    reasonId,
    managerId,
    requesterId,
    hrUserId,
  };
}

/** Columns of a valid requisition; override any of them per test. */
export function requisitionColumns(f: Fixtures, overrides: Record<string, unknown> = {}) {
  return {
    request_no: `HR-TEST-${Math.random().toString(36).slice(2, 8)}`,
    requester_id: f.requesterId,
    department_id: f.departmentId,
    manager_id: f.managerId,
    requisition_date: '2026-11-20',
    job_role_id: f.designationId,
    location_id: f.locationId,
    domain_id: f.domainId,
    employment_type_id: f.employmentTypeId,
    hiring_type: 'NEW_POSITION',
    priority: 'MEDIUM',
    vacancy_count: 2,
    min_experience_years: 1,
    max_experience_years: 3,
    reason_for_hiring: 'Team growth',
    job_description: 'Build features',
    required_skills: ['TypeScript'],
    updated_at: new Date(),
    ...overrides,
  };
}

/** Build a parameterised INSERT from a column → value object. */
export function insertSql(table: string, columns: Record<string, unknown>) {
  const names = Object.keys(columns);
  const placeholders = names.map((_, i) => `$${i + 1}`);
  return {
    sql: `INSERT INTO ${table} (${names.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`,
    params: Object.values(columns),
  };
}

export async function insertRow(
  db: Db,
  table: string,
  columns: Record<string, unknown>,
): Promise<string> {
  const { sql, params } = insertSql(table, columns);
  return insertId(db, sql, params);
}
