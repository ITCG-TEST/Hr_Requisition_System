/**
 * Level 3 — the seed produced the expected system data.
 * Requires `pnpm db:seed` to have run (it is idempotent).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { pool } from './helpers';

afterAll(() => pool.end());

const column = async (sql: string, params: unknown[] = []) =>
  (await pool.query<{ v: string }>(sql, params)).rows.map((r) => r.v);

describe('seeded system data', () => {
  it('has exactly the five system roles', async () => {
    expect(await column(`SELECT code v FROM roles WHERE is_system ORDER BY code`)).toEqual([
      'ADMIN',
      'EMPLOYEE',
      'HR',
      'MANAGER',
      'SUPER_ADMIN',
    ]);
  });

  it.each(['ADMIN', 'SUPER_ADMIN'])(
    'SEC-004: %s has no approval, recruitment, candidate or referral-management permission (only the referral timeline, D-036)',
    async (role) => {
      const adminPermissions = await column(
        `SELECT p.code v FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
        WHERE r.code = $1`,
        [role],
      );
      expect(adminPermissions.length).toBeGreaterThan(0);
      for (const code of adminPermissions) {
        expect(code).toMatch(/^(admin\.|audit\.|referral\.view_timeline$)/);
      }
    },
  );

  it('D-017: only Super Admin may manage Admin accounts', async () => {
    expect(
      await column(
        `SELECT r.code v FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE p.code = 'admin.manage_admins'`,
      ),
    ).toEqual(['SUPER_ADMIN']);
  });

  it('only HR holds the HR approval permission', async () => {
    expect(
      await column(
        `SELECT r.code v FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE p.code = 'requisition.approve_hr'`,
      ),
    ).toEqual(['HR']);
  });

  it('FR-CAN-025: default non-joining reasons', async () => {
    expect(
      await column(`SELECT name v FROM non_joining_reasons WHERE is_active ORDER BY sort_order`),
    ).toEqual([
      'Candidate Rejected Offer',
      'Accepted Another Offer',
      'Salary Expectation Mismatch',
      'Personal Reasons',
      'Candidate Not Responding',
      'Other',
    ]);
  });

  it('FR-CAN-005: candidate sources', async () => {
    expect(
      await column(`SELECT name v FROM candidate_sources WHERE is_active ORDER BY sort_order`),
    ).toEqual([
      'LinkedIn',
      'Naukri',
      'Employee Referral',
      'Company Website',
      'Walk-in',
      'Recruitment Agency',
      'WhatsApp',
      'Indeed',
      'Facebook',
      'Other',
    ]);
  });

  it.each([
    ['domains', ['Sales', 'Engineering', 'Finance', 'Human Resources', 'Operations']],
    ['designations', ['Executive', 'Senior Executive', 'Manager', 'Senior Manager', 'Director']],
  ])('the owner’s %s can be chosen', async (table, names) => {
    const active = await column(`SELECT name v FROM ${table} WHERE is_active`);
    expect(active).toEqual(expect.arrayContaining(names));
  });

  it('Module 2: "not recorded" choices for old records exist, but are not offered on new ones', async () => {
    for (const table of ['non_joining_reasons', 'candidate_sources']) {
      expect(
        await column(
          `SELECT name || ' ' || is_active v FROM ${table} WHERE code = 'NOT_RECORDED_OLD_DATA'`,
        ),
      ).toEqual([
        table === 'candidate_sources'
          ? 'Not recorded (old data) false'
          : 'Reason not recorded (old data) false',
      ]);
    }
  });

  it('D1A: HR gets the three lists, and no other administration', async () => {
    expect(
      await column(
        `SELECT p.code v FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE r.code = 'HR' AND p.code ~ '^(admin|audit)\\.'`,
      ),
    ).toEqual(['admin.recruitment_lists']);
  });

  it('Module 2: only HR may import and export candidates', async () => {
    for (const permission of ['candidate.export', 'import.manage', 'candidate.manage']) {
      expect(
        await column(
          `SELECT r.code v FROM role_permissions rp
             JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
            WHERE r.is_system AND p.code = $1`,
          [permission],
        ),
      ).toEqual(['HR']);
    }
  });

  it('D-007: currency and timezone defaults are settings, not code', async () => {
    const settings = Object.fromEntries(
      (
        await pool.query<{ key: string; value: unknown }>(`SELECT key, value FROM system_settings`)
      ).rows.map((r) => [r.key, r.value]),
    );
    expect(settings['default_currency']).toBe('INR');
    expect(settings['allowed_currencies']).toEqual(['INR']);
    expect(settings['default_time_zone']).toBe('Asia/Kolkata');
  });

  it('every notification template code exists once', async () => {
    const codes = await column(`SELECT code v FROM notification_templates`);
    expect(codes).toContain('REQ_SUBMITTED');
    expect(codes).toContain('REMINDER_PENDING_VERIFICATION');
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe.skipIf(process.env['NODE_ENV'] === 'production')('development data', () => {
  it('Dev Employee reports to Dev Manager; fake users use @dev.example.com', async () => {
    const { rows } = await pool.query<{ employee: string; manager: string }>(
      `SELECT u.full_name employee, m.full_name manager
         FROM users u JOIN users m ON m.id = u.manager_id WHERE u.employee_code = 'DEV-0004'`,
    );
    expect(rows[0]).toEqual({ employee: 'Dev Employee', manager: 'Dev Manager' });
    const emails = await column(`SELECT email v FROM users WHERE employee_code LIKE 'DEV-%'`);
    expect(emails.every((e) => e.endsWith('@dev.example.com'))).toBe(true);
  });
});
