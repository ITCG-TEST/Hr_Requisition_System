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

/** Minutes the time zone is ahead of UTC at that moment. */
function offsetMinutes(at: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const local = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((local - at.getTime()) / 60_000);
}

/** The moment a company day ('YYYY-MM-DD') begins. */
export function startOfCompanyDay(day: string, timeZone: string) {
  const guess = new Date(`${day}T00:00:00Z`);
  return new Date(guess.getTime() - offsetMinutes(guess, timeZone) * 60_000);
}

/** The day after a company day ('YYYY-MM-DD'). */
export function nextDay(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Calendar days from one company day to another ('YYYY-MM-DD'). */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
