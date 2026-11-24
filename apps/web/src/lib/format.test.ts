import { describe, expect, it } from 'vitest';
import { formatDate, formatDay, formatMoney, overallStatus } from './format';

describe('formatting for people', () => {
  it('money uses Indian digit grouping', () => {
    expect(formatMoney('1200000.00', 'INR')).toBe('₹12,00,000');
    expect(formatMoney(null, 'INR')).toBeNull();
  });

  it('the day of a moment follows India time', () => {
    expect(formatDay('2026-11-24T20:00:00.000Z')).toBe('25 Nov 2026'); // 01:30 in India
    expect(formatDay('2026-11-24T10:00:00.000Z')).toBe('24 Nov 2026');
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
