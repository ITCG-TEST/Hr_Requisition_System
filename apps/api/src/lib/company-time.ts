/**
 * Dates as the COMPANY sees them (D-007: Asia/Kolkata today, configurable).
 *
 * The server and database work in UTC. But "today" and "this year" must follow
 * the company's clock: at 00:30 IST on 1 January it is already the new year
 * in India while UTC still says 31 December.
 */

/** 'YYYY-MM-DD' for `at` in `timeZone`. */
export function companyDate(at: Date, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

export function companyYear(at: Date, timeZone: string): number {
  return Number(companyDate(at, timeZone).slice(0, 4));
}
