/**
 * Admin → Audit log (A4, D-047). Needs audit.view (Admin, Super Admin).
 *
 * Every entry shows who, when, what, on which kind of record and the outcome. The
 * details are shown only for the areas an admin manages (sign-in, users, settings,
 * email templates, lists); for HR's records (candidates, referrals, imports,
 * requisitions …) they stay hidden, as Admin does not see that data (SEC-004).
 * Read only: the log itself can never be changed.
 */
import {
  ADMIN_AUDIT_AREAS,
  auditQuerySchema,
  type AuditEntry,
  type AuditOptions,
  type Page,
} from '@hr/shared';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { loadCompanySettings } from '../lib/settings';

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

const area = (action: string) => action.split('.')[0] ?? action;
const shown = (action: string) => (ADMIN_AUDIT_AREAS as readonly string[]).includes(area(action));

export function createAuditAdmin(prisma: PrismaClient) {
  async function list(query: unknown): Promise<Page<AuditEntry>> {
    const q = auditQuerySchema.parse(query);
    const { timeZone } = await loadCompanySettings(prisma);
    const next = (day: string) => {
      const d = new Date(`${day}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    };
    const where: Prisma.AuditLogWhereInput = {
      ...(q.from || q.to
        ? {
            occurredAt: {
              ...(q.from ? { gte: startOfCompanyDay(q.from, timeZone) } : {}),
              ...(q.to ? { lt: startOfCompanyDay(next(q.to), timeZone) } : {}),
            },
          }
        : {}),
      ...(q.action
        ? q.action.includes('.')
          ? { action: q.action }
          : { action: { startsWith: `${q.action}.` } }
        : {}),
      ...(q.actor ? { actor: { fullName: { contains: q.actor, mode: 'insensitive' } } } : {}),
      ...(q.outcome ? { outcome: q.outcome } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        at: r.occurredAt.toISOString(),
        actor: r.actor?.fullName ?? null,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        outcome: r.outcome,
        ipAddress: r.ipAddress,
        details: shown(r.action) ? (r.changes ?? null) : null,
        detailsHidden: !shown(r.action) && r.changes !== null,
      })),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async function options(): Promise<AuditOptions> {
    const actions = await prisma.auditLog.groupBy({ by: ['action'], orderBy: { action: 'asc' } });
    const areas = new Map<string, string[]>();
    for (const { action } of actions) {
      areas.set(area(action), [...(areas.get(area(action)) ?? []), action]);
    }
    return { areas: [...areas].map(([a, list]) => ({ area: a, actions: list })) };
  }

  return { list, options };
}
export type AuditAdmin = ReturnType<typeof createAuditAdmin>;
