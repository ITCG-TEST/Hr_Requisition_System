/**
 * Database seed.  Run with:  pnpm db:seed
 *
 * Part 1 — SYSTEM DATA (every environment):
 *   roles, permissions, role→permission mapping, standard master lists from the SRS,
 *   system settings and notification template placeholders.
 *
 * Part 2 — DEVELOPMENT DATA (never in production):
 *   clearly fake users ("Dev …", @dev.example.com) plus sample department/locations/
 *   designations so later levels have an employee, manager, HR and admin to test with.
 *
 * Every write is an upsert keyed on a stable code, so the seed can be re-run safely.
 */
import { config } from 'dotenv';
import {
  placeholderBody,
  placeholderSubject,
  TEMPLATE_TEXTS,
} from '../src/notifications/templates';
import { htmlToPlain, looksLikeHtml } from '../src/notifications/plain-text';
import type { Permission } from '@hr/shared';
import { createPrismaClient } from '../src/db/client';

config({ path: '../../.env', quiet: true });

const prisma = createPrismaClient();
const isProduction = process.env['NODE_ENV'] === 'production';

// -----------------------------------------------------------------------------
// Part 1 — system data
// -----------------------------------------------------------------------------

const ROLES = [
  {
    code: 'EMPLOYEE',
    name: 'Employee',
    description: 'Raise requisitions and referrals; view own records.',
  },
  { code: 'MANAGER', name: 'Manager', description: 'Decide on requisitions of direct reports.' },
  {
    code: 'HR',
    name: 'HR',
    description: 'HR approval, recruitment, candidates, imports, referrals.',
  },
  {
    code: 'ADMIN',
    name: 'Administrator',
    description: 'Configuration only. No business approval rights (SEC-004).',
  },
  {
    code: 'SUPER_ADMIN',
    name: 'Super Administrator',
    description:
      'Administrator who can also manage Admin accounts. No business approval rights (SEC-004).',
  },
] as const;

// Typed against @hr/shared: a missing or misspelt permission is a compile error.
const PERMISSIONS: Record<Permission, string> = {
  'requisition.create': 'Create and submit hiring requisitions',
  'requisition.view_own': 'View own requisitions and their approval progress',
  'vacancy.view_published': 'Browse published openings (no salary or internal remarks)',
  'referral.create': 'Submit active-vacancy and general referrals',
  'referral.view_own': 'View own referrals and permitted status',
  'requisition.manager_queue':
    'Open the manager approval portal (decision still requires being the assigned manager)',
  'requisition.hr_queue': 'View the HR approval queue',
  'requisition.approve_hr': 'Approve, reject or return requisitions at HR stage',
  'recruitment.manage': 'Assign recruiters, track vacancies, hold/resume/close requisitions',
  'requisition.publish': 'Publish approved requisitions for employee referrals',
  'candidate.manage':
    'Create and manage candidates, screening, interviews, follow-ups, decisions, joining',
  'candidate.view_confidential':
    'View candidate salary, interview feedback, HR remarks and documents',
  'candidate.export': 'Export candidate lists (recorded; without salaries)',
  'import.manage': 'Upload historical spreadsheets and verify imported records',
  'referral.manage': 'Review all referrals, link duplicates, update status',
  'referral.view_timeline':
    'See when each referral was submitted, moved stage and closed (no contact details)',
  'report.view': 'View recruitment reports and dashboards',
  'report.export': 'Export reports to Excel',
  'admin.users': 'Manage users, departments, roles and reporting hierarchy',
  'admin.master_data': 'Manage master lists',
  'admin.recruitment_lists': 'Manage the source, domain and designation lists',
  'admin.settings': 'Manage system and referral settings',
  'admin.templates': 'Manage email templates',
  'admin.manage_admins': 'Grant or remove the Admin and Super Admin roles',
  'audit.view': 'View audit logs',
};

const ROLE_PERMISSIONS: Record<(typeof ROLES)[number]['code'], Permission[]> = {
  EMPLOYEE: [
    'requisition.create',
    'requisition.view_own',
    'vacancy.view_published',
    'referral.create',
    'referral.view_own',
  ],
  MANAGER: ['requisition.manager_queue'],
  HR: [
    'requisition.hr_queue',
    'requisition.approve_hr',
    'recruitment.manage',
    'requisition.publish',
    'candidate.manage',
    'candidate.view_confidential',
    'candidate.export',
    'import.manage',
    'referral.manage',
    'referral.view_timeline',
    'report.view',
    'report.export',
    // Asked for by the owner (D1A): HR and Admin manage these three lists.
    'admin.recruitment_lists',
  ],
  // Deliberately NO approval / recruitment / candidate permissions (SEC-004).
  ADMIN: [
    'admin.users',
    'admin.master_data',
    'admin.recruitment_lists',
    'admin.settings',
    'admin.templates',
    'audit.view',
    // Dates and outcomes only, no contact details (D-036).
    'referral.view_timeline',
  ],
  // Same limits as ADMIN (SEC-004): "super" means managing admins, NOT approving (D-017).
  SUPER_ADMIN: [
    'admin.users',
    'admin.master_data',
    'admin.recruitment_lists',
    'admin.settings',
    'admin.templates',
    'admin.manage_admins',
    'audit.view',
    'referral.view_timeline',
  ],
};

type MasterItem = { code: string; name: string };
const list = (...names: string[]): MasterItem[] =>
  names.map((name) => ({
    code: name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, ''),
    name,
  }));

const EMPLOYMENT_TYPES = list('Full-time', 'Contract', 'Intern', 'Consultant');
const CANDIDATE_SOURCES = list(
  'LinkedIn',
  'Naukri',
  'Employee Referral',
  'Company Website',
  'Walk-in',
  'Recruitment Agency',
  'Other',
);
/** Asked for by the owner on 2026-11-25; listed before "Other" (sort order 70). */
const MORE_CANDIDATE_SOURCES = list('WhatsApp', 'Indeed', 'Facebook');
/** The company's departments / domains and designations, sent by the owner on 2026-11-25. */
const DOMAINS = list('Sales', 'Engineering', 'Finance', 'Human Resources', 'Operations');
const DESIGNATIONS = list('Executive', 'Senior Executive', 'Manager', 'Senior Manager', 'Director');
const INTERVIEW_TYPES = list('Technical', 'HR', 'Managerial', 'Final');
const NON_JOINING_REASONS = list(
  'Candidate Rejected Offer',
  'Accepted Another Offer',
  'Salary Expectation Mismatch',
  'Personal Reasons',
  'Candidate Not Responding',
  'Other',
);
const CONTACT_METHODS = list('Phone', 'Email', 'WhatsApp', 'LinkedIn', 'In Person');
/** Only for old imported records. Inactive: not offered on new records. */
const OLD_DATA_REASON = {
  code: 'NOT_RECORDED_OLD_DATA',
  name: 'Reason not recorded (old data)',
};
const OLD_DATA_SOURCE = { code: 'NOT_RECORDED_OLD_DATA', name: 'Not recorded (old data)' };

const EXPERIENCE_BANDS = [
  { code: 'BAND_0_2', name: '0–2 years', minYears: 0, maxYears: 2 },
  { code: 'BAND_2_5', name: '2–5 years', minYears: 2, maxYears: 5 },
  { code: 'BAND_5_8', name: '5–8 years', minYears: 5, maxYears: 8 },
  { code: 'BAND_8_12', name: '8–12 years', minYears: 8, maxYears: 12 },
  { code: 'BAND_12_PLUS', name: '12+ years', minYears: 12, maxYears: null },
];

const SETTINGS: { key: string; value: unknown; description: string }[] = [
  {
    key: 'default_currency',
    value: 'INR',
    description: 'Currency used when none is chosen (D-007)',
  },
  {
    key: 'allowed_currencies',
    value: ['INR'],
    description: 'Currencies selectable on salary fields (D-007)',
  },
  {
    key: 'default_time_zone',
    value: 'Asia/Kolkata',
    description: 'Display timezone when user/location has none (D-007)',
  },
  { key: 'max_upload_mb', value: 10, description: 'Maximum upload size per file' },
  {
    key: 'allowed_upload_types',
    value: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    description: 'Allowed MIME types for resumes/attachments (SRS Q6 to confirm)',
  },
  {
    key: 'approval_reminder_hours',
    value: 48,
    description: 'Pending approval reminder interval (SRS Q12 to confirm)',
  },
  {
    key: 'verification_reminder_hours',
    value: 72,
    description: 'Pending import verification reminder interval',
  },
  {
    key: 'import.max_upload_mb',
    value: 10,
    description: 'Maximum size of an Excel or CSV file to import',
  },
  {
    key: 'import.max_rows',
    value: 5000,
    description: 'Maximum number of rows in a file to import',
  },
  { key: 'referral.enabled', value: true, description: 'Allow employees to submit referrals' },
  {
    key: 'referral.consent_text',
    value:
      "I confirm that I have permission from the candidate to share their contact information and resume with the company's HR team for recruitment consideration.",
    description: 'Consent wording shown on the referral form (SRS §5.5)',
  },
  {
    key: 'referral.consent_version',
    value: 'v1',
    description: 'Version stored with each referral consent',
  },
];

// Codes match FR-NOT-001…014. Wording is a placeholder until Level 11 (email templates).
const TEMPLATES: [code: string, name: string][] = [
  ['REQ_SUBMITTED', 'Requisition submitted (to manager)'],
  ['REQ_MANAGER_APPROVED', 'Manager approved (to HR)'],
  ['REQ_MANAGER_REJECTED', 'Manager rejected (to requester)'],
  ['REQ_CHANGES_REQUESTED', 'Changes requested (to requester)'],
  ['REQ_HR_APPROVED', 'HR approved (to requester and manager)'],
  ['REQ_HR_REJECTED', 'HR rejected (to requester and manager)'],
  ['REQ_HR_CLARIFICATION', 'HR clarification required (to requester)'],
  ['REQ_RESUBMITTED_TO_HR', 'Requester answered HR and resubmitted (to HR)'],
  ['REQ_CANCELLED', 'Requisition cancelled by the requester (to manager)'],
  ['REQ_POSITIONS_CANCELLED', 'Positions cancelled (to requester and manager)'],
  ['RECRUITER_ASSIGNED', 'Recruiter assigned (to recruiter)'],
  ['INTERVIEW_SCHEDULED', 'Interview scheduled (to interviewer)'],
  ['INTERVIEW_FEEDBACK_SUBMITTED', 'Interview feedback submitted (to HR)'],
  ['REFERRAL_SUBMITTED', 'Referral submitted (to HR)'],
  ['REFERRAL_STATUS_UPDATED', 'Referral status updated (to referrer)'],
  ['CANDIDATE_JOINED', 'Candidate joined (to requester and manager)'],
  ['REQ_COMPLETED', 'Requisition completed (to requester and manager)'],
  ['REMINDER_PENDING_APPROVAL', 'Pending approval reminder (to manager)'],
  ['REMINDER_PENDING_VERIFICATION', 'Pending verification reminder (to HR)'],
];

type MasterRow = MasterItem & { sortOrder: number };

/** Upserts a master list by code; `upsert` is the typed Prisma call for that table. */
async function upsertMaster(items: MasterItem[], upsert: (row: MasterRow) => Promise<unknown>) {
  for (const [i, item] of items.entries()) {
    await upsert({ ...item, sortOrder: (i + 1) * 10 });
  }
}

/** Builds the upsert arguments shared by every master table: insert if missing, never overwrite. */
const byCode = (row: MasterRow) => ({ where: { code: row.code }, update: {}, create: row });

async function seedSystemData() {
  for (const role of ROLES) {
    await prisma.role.upsert({
      where: { code: role.code },
      update: { name: role.name, description: role.description, isSystem: true },
      create: { ...role, isSystem: true },
    });
  }
  for (const [code, description] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({
      where: { code },
      update: { description },
      create: { code, description },
    });
  }
  for (const [roleCode, permissionCodes] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    for (const code of permissionCodes) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { code } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        update: {},
        create: { roleId: role.id, permissionId: permission.id },
      });
    }
  }

  await upsertMaster(EMPLOYMENT_TYPES, (row) => prisma.employmentType.upsert(byCode(row)));
  await upsertMaster(CANDIDATE_SOURCES, (row) => prisma.candidateSource.upsert(byCode(row)));
  for (const [i, source] of MORE_CANDIDATE_SOURCES.entries()) {
    const row = { ...source, sortOrder: 61 + i };
    await prisma.candidateSource.upsert(byCode(row));
  }
  await upsertMaster(DOMAINS, (row) => prisma.domain.upsert(byCode(row)));
  await upsertMaster(DESIGNATIONS, (row) => prisma.designation.upsert(byCode(row)));
  await upsertMaster(INTERVIEW_TYPES, (row) => prisma.interviewType.upsert(byCode(row)));
  await upsertMaster(NON_JOINING_REASONS, (row) => prisma.nonJoiningReason.upsert(byCode(row)));
  await upsertMaster(CONTACT_METHODS, (row) => prisma.contactMethod.upsert(byCode(row)));
  await prisma.nonJoiningReason.upsert({
    where: { code: OLD_DATA_REASON.code },
    update: {},
    create: { ...OLD_DATA_REASON, sortOrder: 999, isActive: false },
  });
  await prisma.candidateSource.upsert({
    where: { code: OLD_DATA_SOURCE.code },
    update: {},
    create: { ...OLD_DATA_SOURCE, sortOrder: 999, isActive: false },
  });
  for (const [i, band] of EXPERIENCE_BANDS.entries()) {
    await prisma.experienceBand.upsert({
      where: { code: band.code },
      update: {},
      create: { ...band, sortOrder: (i + 1) * 10 },
    });
  }

  for (const s of SETTINGS) {
    // update: {} — never overwrite a value an admin has changed
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: {},
      create: { ...s, value: s.value as object },
    });
  }

  for (const [code, name] of TEMPLATES) {
    const text = TEMPLATE_TEXTS[code];
    const subject = text?.subject ?? placeholderSubject(name);
    const body = text?.body ?? placeholderBody(name);
    let existing = await prisma.notificationTemplate.findUnique({ where: { code } });
    // D-051: templates are plain text. One still in the earlier HTML (edited or not) is
    // turned into the same wording as plain text; an unedited one then equals the standard.
    if (
      existing &&
      (looksLikeHtml(existing.bodyHtmlTemplate) || looksLikeHtml(existing.subjectTemplate))
    ) {
      existing = await prisma.notificationTemplate.update({
        where: { code },
        data: {
          subjectTemplate: htmlToPlain(existing.subjectTemplate),
          bodyHtmlTemplate: htmlToPlain(existing.bodyHtmlTemplate),
        },
      });
    }
    if (!existing) {
      await prisma.notificationTemplate.create({
        data: { code, name: text?.name ?? name, subjectTemplate: subject, bodyHtmlTemplate: body },
      });
    } else if (
      // Level 11: the first placeholder text is replaced; an edited template never is.
      existing.bodyHtmlTemplate === placeholderBody(existing.name) &&
      existing.subjectTemplate === placeholderSubject(existing.name)
    ) {
      await prisma.notificationTemplate.update({
        where: { code },
        data: { name: text?.name ?? name, subjectTemplate: subject, bodyHtmlTemplate: body },
      });
    }
  }
}

// -----------------------------------------------------------------------------
// Part 2 — development data (fake, clearly labelled)
// -----------------------------------------------------------------------------

const DEV_USERS = [
  {
    employeeCode: 'DEV-0001',
    fullName: 'Dev Admin',
    email: 'admin@dev.example.com',
    designation: 'SYSTEM_ADMINISTRATOR',
    roles: ['ADMIN', 'EMPLOYEE'],
    manager: null,
  },
  {
    employeeCode: 'DEV-0002',
    fullName: 'Dev HR',
    email: 'hr@dev.example.com',
    designation: 'HR_EXECUTIVE',
    roles: ['HR', 'EMPLOYEE'],
    manager: null,
  },
  {
    employeeCode: 'DEV-0003',
    fullName: 'Dev Manager',
    email: 'manager@dev.example.com',
    designation: 'ENGINEERING_MANAGER',
    roles: ['MANAGER', 'EMPLOYEE'],
    manager: null,
  },
  {
    employeeCode: 'DEV-0004',
    fullName: 'Dev Employee',
    email: 'employee@dev.example.com',
    designation: 'SOFTWARE_ENGINEER',
    roles: ['EMPLOYEE'],
    manager: 'DEV-0003',
  },
  {
    employeeCode: 'DEV-0005',
    fullName: 'Dev Other Manager',
    email: 'other.manager@dev.example.com',
    designation: 'ENGINEERING_MANAGER',
    roles: ['MANAGER', 'EMPLOYEE'],
    manager: null,
  },
  {
    employeeCode: 'DEV-0006',
    fullName: 'Dev Employee Without Manager',
    email: 'no.manager@dev.example.com',
    designation: 'SOFTWARE_ENGINEER',
    roles: ['EMPLOYEE'],
    manager: null,
  },
  {
    employeeCode: 'DEV-0007',
    fullName: 'Dev Super Admin',
    email: 'super.admin@dev.example.com',
    designation: 'SYSTEM_ADMINISTRATOR',
    roles: ['SUPER_ADMIN', 'EMPLOYEE'],
    manager: null,
  },
] as const;

async function seedDevelopmentData() {
  const department = await prisma.department.upsert({
    where: { code: 'DEV-ENG' },
    update: {},
    create: { code: 'DEV-ENG', name: 'Engineering (DEV)' },
  });
  await upsertMaster(
    [
      { code: 'DEV_SOFTWARE', name: 'Software Development (DEV)' },
      { code: 'DEV_QA', name: 'Quality Assurance (DEV)' },
    ],
    (row) => prisma.domain.upsert(byCode(row)),
  );
  const location = await prisma.location.upsert({
    where: { code: 'DEV_HQ' },
    update: {},
    create: {
      code: 'DEV_HQ',
      name: 'Head Office (DEV)',
      countryCode: 'IN',
      timeZone: 'Asia/Kolkata',
      sortOrder: 10,
    },
  });
  await upsertMaster(
    [
      { code: 'SOFTWARE_ENGINEER', name: 'Software Engineer' },
      { code: 'ENGINEERING_MANAGER', name: 'Engineering Manager' },
      { code: 'HR_EXECUTIVE', name: 'HR Executive' },
      { code: 'SYSTEM_ADMINISTRATOR', name: 'System Administrator' },
    ],
    (row) => prisma.designation.upsert(byCode(row)),
  );

  // First pass: users without managers; second pass: set managers (they must exist first).
  for (const u of DEV_USERS) {
    const designation = await prisma.designation.findUniqueOrThrow({
      where: { code: u.designation },
    });
    const user = await prisma.user.upsert({
      where: { employeeCode: u.employeeCode },
      update: {},
      create: {
        employeeCode: u.employeeCode,
        fullName: u.fullName,
        email: u.email,
        designationId: designation.id,
        departmentId: department.id,
        locationId: location.id,
      },
    });
    for (const roleCode of u.roles) {
      const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
    }
  }
  for (const u of DEV_USERS) {
    if (!u.manager) continue;
    const manager = await prisma.user.findUniqueOrThrow({ where: { employeeCode: u.manager } });
    await prisma.user.update({
      where: { employeeCode: u.employeeCode },
      data: { managerId: manager.id },
    });
  }
}

async function main() {
  console.log('[seed] System data …');
  await seedSystemData();
  if (isProduction) {
    console.log('[seed] NODE_ENV=production → development data skipped.');
  } else {
    console.log('[seed] Development data (fake users @dev.example.com) …');
    await seedDevelopmentData();
  }
  const counts = {
    roles: await prisma.role.count(),
    permissions: await prisma.permission.count(),
    rolePermissions: await prisma.rolePermission.count(),
    candidateSources: await prisma.candidateSource.count(),
    nonJoiningReasons: await prisma.nonJoiningReason.count(),
    settings: await prisma.systemSetting.count(),
    templates: await prisma.notificationTemplate.count(),
    users: await prisma.user.count(),
  };
  console.log('[seed] Done:', counts);
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
