import { describe, expect, it } from 'vitest';
import { formatDate, formatMoney, overallStatus } from './format';

describe('formatting for people', () => {
  it('money uses Indian digit grouping', () => {
    expect(formatMoney('1200000.00', 'INR')).toBe('₹12,00,000');
    expect(formatMoney(null, 'INR')).toBeNull();
  });

  it('dates read like "23 Nov 2026", without shifting a day', () => {
    expect(formatDate('2026-11-23')).toBe('23 Nov 2026');
    expect(formatDate('2027-01-01')).toBe('01 Jan 2027');
  });

  it.each([
    [
      { managerStatus: 'PENDING', hrStatus: 'NOT_STARTED', recruitmentStatus: 'NOT_STARTED' },
      'Waiting for manager',
    ],
    [
      {
        managerStatus: 'CHANGES_REQUESTED',
        hrStatus: 'NOT_STARTED',
        recruitmentStatus: 'NOT_STARTED',
      },
      'Changes requested',
    ],
    [
      { managerStatus: 'REJECTED', hrStatus: 'NOT_STARTED', recruitmentStatus: 'NOT_STARTED' },
      'Rejected by manager',
    ],
    [
      { managerStatus: 'APPROVED', hrStatus: 'PENDING', recruitmentStatus: 'NOT_STARTED' },
      'Waiting for HR',
    ],
    [
      {
        managerStatus: 'APPROVED',
        hrStatus: 'CLARIFICATION_REQUIRED',
        recruitmentStatus: 'NOT_STARTED',
      },
      'Question from HR',
    ],
    [
      { managerStatus: 'APPROVED', hrStatus: 'APPROVED', recruitmentStatus: 'IN_PROGRESS' },
      'Hiring in progress',
    ],
    [
      { managerStatus: 'APPROVED', hrStatus: 'APPROVED', recruitmentStatus: 'COMPLETED' },
      'Completed',
    ],
  ] as const)('overall status %o → %s', (statuses, label) => {
    expect(overallStatus(statuses).label).toBe(label);
  });
});
