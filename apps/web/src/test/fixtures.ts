import type { RequisitionDetail, RequisitionFormOptions, RequisitionSummary } from '@hr/shared';

export const summary = (overrides: Partial<RequisitionSummary> = {}): RequisitionSummary => ({
  id: '11111111-1111-4111-8111-111111111111',
  requestNo: 'HR-2026-0001',
  jobRole: 'Software Engineer',
  department: 'Engineering (DEV)',
  vacancyCount: 2,
  priority: 'HIGH',
  requisitionDate: '2026-11-23',
  managerStatus: 'PENDING',
  hrStatus: 'NOT_STARTED',
  recruitmentStatus: 'NOT_STARTED',
  positionsFilled: 0,
  createdAt: '2026-11-23T06:00:00.000Z',
  ...overrides,
});

export const detail = (overrides: Partial<RequisitionDetail> = {}): RequisitionDetail => ({
  ...summary(),
  version: 1,
  allowedActions: [],
  requester: { id: 'u4', name: 'Dev Employee', employeeCode: 'DEV-0004' },
  manager: { id: 'u3', name: 'Dev Manager' },
  recruiter: null,
  positionsCancelled: 0,
  isPublished: false,
  location: { id: '33333333-3333-4333-8333-333333333333', name: 'Head Office (DEV)' },
  domain: { id: '44444444-4444-4444-8444-444444444444', name: 'Software Development (DEV)' },
  employmentType: { id: '55555555-5555-4555-8555-555555555555', name: 'Full-time' },
  jobRoleId: '22222222-2222-4222-8222-222222222222',
  hiringType: 'NEW_POSITION',
  minExperienceYears: 3,
  maxExperienceYears: 6,
  salaryBudgetMin: '1200000.00',
  salaryBudgetMax: '1800000.00',
  salaryCurrency: 'INR',
  reasonForHiring: 'Client portal project.',
  jobDescription: 'Build the portal.',
  requiredSkills: ['TypeScript', 'React'],
  remarks: null,
  requirementReceivedAt: '2026-11-23T06:00:00.000Z',
  approvals: [],
  history: [
    {
      eventType: 'SUBMITTED',
      actor: 'Dev Employee',
      remarks: null,
      occurredAt: '2026-11-23T06:00:00.000Z',
    },
  ],
  ...overrides,
});

export const formOptions = (
  overrides: Partial<RequisitionFormOptions> = {},
): RequisitionFormOptions => ({
  requester: {
    fullName: 'Dev Employee',
    department: { id: 'dep1', name: 'Engineering (DEV)' },
    manager: { id: 'u3', name: 'Dev Manager' },
  },
  blockers: [],
  today: '2026-11-23',
  jobRoles: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Software Engineer' }],
  locations: [{ id: '33333333-3333-4333-8333-333333333333', name: 'Head Office (DEV)' }],
  domains: [{ id: '44444444-4444-4444-8444-444444444444', name: 'Software Development (DEV)' }],
  employmentTypes: [{ id: '55555555-5555-4555-8555-555555555555', name: 'Full-time' }],
  hiringTypes: ['NEW_POSITION', 'REPLACEMENT'],
  priorities: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
  currencies: { default: 'INR', allowed: ['INR'] },
  ...overrides,
});
