/** Level 6 — "today" and "this year" follow the company clock (D-007), not UTC. */
import { describe, expect, it } from 'vitest';
import { companyDate, companyYear } from '../../src/lib/company-time';

describe('company time', () => {
  it('00:30 IST on 1 January is already the new year, while UTC is still 31 December', () => {
    const at = new Date('2026-12-31T19:00:00Z'); // = 2027-01-01 00:30 in India
    expect(companyDate(at, 'Asia/Kolkata')).toBe('2027-01-01');
    expect(companyYear(at, 'Asia/Kolkata')).toBe(2027);
    expect(companyYear(at, 'UTC')).toBe(2026);
  });

  it('formats as YYYY-MM-DD', () => {
    expect(companyDate(new Date('2026-03-05T06:00:00Z'), 'Asia/Kolkata')).toBe('2026-03-05');
  });
});
