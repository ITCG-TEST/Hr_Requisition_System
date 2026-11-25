/**
 * Human-readable request numbers: HR-2026-0001, HR-2026-0002, …
 *
 * One atomic SQL statement (design §12). Two people submitting at the same
 * instant get different numbers, because PostgreSQL makes the second wait for
 * the first. It must run INSIDE the submission transaction: if the submission
 * fails, the number is given back. Numbering restarts every (company) year.
 */
import type { Prisma } from '../generated/prisma/client';

/** HR-2026-0001 (requisitions), REF-2026-0001 (referrals), CAN-2026-0001 (candidates): one counter per prefix and year. */
export async function nextNumber(
  tx: Prisma.TransactionClient,
  prefix: 'HR' | 'REF' | 'CAN',
  year: number,
) {
  const [row] = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO id_counters (prefix, year, last_value) VALUES (${prefix}, ${year}, 1)
    ON CONFLICT (prefix, year) DO UPDATE SET last_value = id_counters.last_value + 1
    RETURNING last_value`;
  if (!row) throw new Error('id_counters did not return a value');
  return `${prefix}-${year}-${String(row.last_value).padStart(4, '0')}`;
}
