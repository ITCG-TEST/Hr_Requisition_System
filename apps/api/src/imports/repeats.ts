/**
 * Repeats inside one file (D5A): rows of the same import that share a phone or an email,
 * where nobody outside the file (a candidate, a live referral, a row of another import)
 * has that phone or email. Old sheets list one person on several rows; HR can say once
 * that each group is one person.
 *
 * Rows sharing a phone with one row and an email with another join one group.
 */
import { Prisma } from '../generated/prisma/client';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface RepeatRow {
  id: string;
  rowNumber: number;
  version: number;
  decided: boolean;
  sameAs: string | null;
}
export interface RepeatGroup {
  /** The first row of the group: it becomes the candidate. */
  keeper: RepeatRow;
  others: RepeatRow[];
}

const outside = (column: 'email_normalized' | 'phone_normalized') => {
  const c = Prisma.raw(column);
  return Prisma.sql`(r.${c} IS NOT NULL AND (
    EXISTS (SELECT 1 FROM candidates c WHERE c.${c} = r.${c})
    OR EXISTS (SELECT 1 FROM referrals f
                WHERE f.${c} = r.${c} AND f.status NOT IN ('REJECTED', 'WITHDRAWN'))
    OR EXISTS (SELECT 1 FROM import_records o JOIN import_batches b ON b.id = o.batch_id
                WHERE o.${c} = r.${c} AND o.batch_id <> r.batch_id AND b.status <> 'CANCELLED'
                  AND o.verification_status <> 'REJECTED' AND o.row_action <> 'SKIP')))`;
};

export async function repeatGroups(db: Db, batchId: string): Promise<RepeatGroup[]> {
  const rows = await db.$queryRaw<
    (RepeatRow & { phone: string | null; email: string | null; outside: boolean })[]
  >`
    SELECT r.id, r.row_number AS "rowNumber", r.version,
           r.phone_normalized AS phone, r.email_normalized AS email,
           (r.mapped_data ? 'decided') AS decided,
           r.mapped_data #>> '{sameAs,id}' AS "sameAs",
           (${outside('phone_normalized')} OR ${outside('email_normalized')}) AS outside
      FROM import_records r
     WHERE r.batch_id = ${batchId}::uuid AND r.row_action <> 'SKIP'
       AND r.verification_status <> 'REJECTED'
       AND (r.phone_normalized IS NOT NULL OR r.email_normalized IS NOT NULL)
     ORDER BY r.row_number`;

  // Union-find over shared phones and emails.
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const first = new Map<string, number>();
  rows.forEach((r, i) => {
    for (const key of [r.phone && `p:${r.phone}`, r.email && `e:${r.email}`]) {
      if (!key) continue;
      const j = first.get(key);
      if (j === undefined) first.set(key, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, typeof rows>();
  rows.forEach((r, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), r]));

  return [...groups.values()]
    .filter((g) => g.length > 1 && !g.some((r) => r.outside))
    .map((g) => {
      const [keeper, ...others] = g.map(({ id, rowNumber, version, decided, sameAs }) => ({
        id,
        rowNumber,
        version,
        decided,
        sameAs,
      }));
      return { keeper: keeper!, others };
    });
}

/** For the import's numbers: groups, rows in them, and groups not yet marked. */
export async function repeatSummary(db: Db, batchId: string) {
  const groups = await repeatGroups(db, batchId);
  return {
    people: groups.length,
    rows: groups.reduce((n, g) => n + 1 + g.others.length, 0),
    open: groups.filter((g) => g.others.some((o) => !o.decided)).length,
  };
}
