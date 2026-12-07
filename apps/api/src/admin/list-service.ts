/**
 * Dropdown lists (Module 2, D1A; A2): sources, domains, designations (HR and Admin), and
 * departments, locations, employment types, interview types, contact methods and reasons
 * for not joining (Admin). Departments are always A to Z (no order column).
 *
 * Nothing is deleted: an option is hidden, so old records keep it. Changes to one
 * list happen one after the other (lock), so a name cannot be added twice at once.
 */
import type { Request } from 'express';
import {
  addListItemSchema,
  canReorder,
  changeListItemSchema,
  reorderListSchema,
  type ListItem,
  type ListKey,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { businessRule, conflict, notFound } from '../lib/errors';
import { fieldError } from '../requisitions/requisition-service';

const STALE = 'This list was changed by someone else. Please reload and try again.';
/** Only for imported old records: never offered, so never shown here. */
const OLD_DATA = 'NOT_RECORDED_OLD_DATA';
/** Used by the system's own rules (referrals). */
const LOCKED = ['EMPLOYEE_REFERRAL'];

const ENTITY: Record<ListKey, string> = {
  sources: 'candidate_source',
  domains: 'domain',
  designations: 'designation',
  departments: 'department',
  locations: 'location',
  employmentTypes: 'employment_type',
  interviewTypes: 'interview_type',
  contactMethods: 'contact_method',
  nonJoiningReasons: 'non_joining_reason',
};

/** The tables share code, name, sort order and "in use" (departments: no sort order). */
function table(db: Prisma.TransactionClient | PrismaClient, list: ListKey) {
  type Table = Prisma.TransactionClient['domain'];
  const tables: Record<ListKey, unknown> = {
    sources: db.candidateSource,
    domains: db.domain,
    designations: db.designation,
    departments: db.department,
    locations: db.location,
    employmentTypes: db.employmentType,
    interviewTypes: db.interviewType,
    contactMethods: db.contactMethod,
    nonJoiningReasons: db.nonJoiningReason,
  };
  return tables[list] as Table;
}

const where = { code: { not: OLD_DATA } };
const orderFor = (list: ListKey) =>
  canReorder(list)
    ? [{ sortOrder: 'asc' as const }, { name: 'asc' as const }]
    : [{ name: 'asc' as const }];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const toCode = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'OPTION';

export function createListService(prisma: PrismaClient) {
  async function get(list: ListKey): Promise<ListItem[]> {
    const rows = await table(prisma, list).findMany({ where, orderBy: orderFor(list) });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      isActive: r.isActive,
      locked: LOCKED.includes(r.code),
    }));
  }

  /** One change to a list at a time. */
  function change(list: ListKey, work: (tx: Prisma.TransactionClient) => Promise<void>) {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`list:${list}`}, 0))`;
      await work(tx);
    });
  }

  /** Every name once, whatever its capital letters; hidden and reserved ones too. */
  async function refuseDuplicate(
    tx: Prisma.TransactionClient,
    list: ListKey,
    name: string,
    exceptId?: string,
  ) {
    const rows = await table(tx, list).findMany({
      select: { id: true, name: true, isActive: true },
    });
    const twin = rows.find((r) => r.id !== exceptId && same(r.name, name));
    if (twin) {
      throw fieldError([
        {
          path: 'name',
          message: twin.isActive
            ? `“${twin.name}” is already in the list`
            : `“${twin.name}” is already in the list, but hidden`,
        },
      ]);
    }
  }

  async function add(req: Request, list: ListKey, body: unknown): Promise<ListItem[]> {
    const { name } = addListItemSchema.parse(body);
    await change(list, async (tx) => {
      await refuseDuplicate(tx, list, name);
      const rows = (await table(tx, list).findMany({
        select: { code: true, ...(canReorder(list) ? { sortOrder: true } : {}) },
      })) as { code: string; sortOrder?: number }[];
      // The codes the system itself uses are taken in every list.
      const codes = new Set([...rows.map((r) => r.code), OLD_DATA, ...LOCKED]);
      const base = toCode(name);
      let code = base;
      for (let n = 2; codes.has(code); n += 1) code = `${base}_${n}`;
      const last = Math.max(
        0,
        ...rows.filter((r) => r.code !== OLD_DATA).map((r) => r.sortOrder ?? 0),
      );
      const created = await table(tx, list).create({
        data: { code, name, ...(canReorder(list) ? { sortOrder: last + 10 } : {}) } as {
          code: string;
          name: string;
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'list.added',
          entityType: ENTITY[list],
          entityId: created.id,
          changes: { name },
        }),
      });
    });
    return get(list);
  }

  async function update(
    req: Request,
    list: ListKey,
    id: string,
    body: unknown,
  ): Promise<ListItem[]> {
    const input = changeListItemSchema.parse(body);
    await change(list, async (tx) => {
      const row = await table(tx, list).findFirst({ where: { id, ...where } });
      if (!row) throw notFound('Option not found');
      if (row.name !== input.seen.name || row.isActive !== input.seen.isActive) {
        throw conflict(STALE);
      }
      if (LOCKED.includes(row.code)) {
        throw businessRule('The system uses this option, so it cannot be changed.');
      }
      if ('name' in input) {
        if (input.name === row.name) throw businessRule('Nothing to change.');
        await refuseDuplicate(tx, list, input.name, id);
        await table(tx, list).update({ where: { id }, data: { name: input.name } });
        await tx.auditLog.create({
          data: auditData(req, {
            action: 'list.renamed',
            entityType: ENTITY[list],
            entityId: id,
            changes: { from: row.name, to: input.name },
          }),
        });
        return;
      }
      if (input.isActive === row.isActive) throw businessRule('Nothing to change.');
      if (!input.isActive) {
        const left = await table(tx, list).count({ where: { ...where, isActive: true } });
        if (left <= 1) throw businessRule('At least one option must stay visible.');
      }
      await table(tx, list).update({ where: { id }, data: { isActive: input.isActive } });
      await tx.auditLog.create({
        data: auditData(req, {
          action: input.isActive ? 'list.shown' : 'list.hidden',
          entityType: ENTITY[list],
          entityId: id,
          changes: { name: row.name },
        }),
      });
    });
    return get(list);
  }

  async function reorder(req: Request, list: ListKey, body: unknown): Promise<ListItem[]> {
    const { seen, order } = reorderListSchema.parse(body);
    if (!canReorder(list)) throw businessRule('Departments are always listed A to Z.');
    await change(list, async (tx) => {
      const rows = await table(tx, list).findMany({
        where,
        orderBy: orderFor(list),
        select: { id: true, name: true },
      });
      const current = rows.map((r) => r.id);
      if (current.join() !== seen.join()) throw conflict(STALE);
      if ([...order].sort().join() !== [...current].sort().join()) {
        throw fieldError([{ path: 'order', message: 'Every option must be listed once' }]);
      }
      for (const [i, id] of order.entries()) {
        await table(tx, list).update({ where: { id }, data: { sortOrder: (i + 1) * 10 } });
      }
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'list.reordered',
          entityType: ENTITY[list],
          changes: { order: order.map((id) => rows.find((r) => r.id === id)?.name ?? id) },
        }),
      });
    });
    return get(list);
  }

  return { get, add, update, reorder };
}

export type ListService = ReturnType<typeof createListService>;
