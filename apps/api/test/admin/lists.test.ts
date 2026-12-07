/** D1A — lists managed by HR and Admin (test database). Each test uses its own names. */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { RECRUITMENT_LISTS, type ListItem, type ListKey } from '@hr/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const ADMIN = 'DEV-0001';

const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1/lists/${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
const items = async (list: ListKey) => (await call('get', list)).body.data as ListItem[];
const find = async (list: ListKey, name: string) => {
  const item = (await items(list)).find((i) => i.name === name);
  if (!item) throw new Error(`${name} not in ${list}`);
  return item;
};
const seen = ({ name, isActive }: ListItem) => ({ name, isActive });
const unique = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;
async function add(list: ListKey, name = unique('Option')) {
  expect((await call('post', list, { name })).status).toBe(201);
  return find(list, name);
}
const auditOf = (res: request.Response) =>
  prisma.auditLog.findMany({ where: { requestId: String(res.headers['x-request-id']) } });

// Other test files look at these lists: leave them as they were.
const before: Record<string, { id: string; name: string; sortOrder: number; isActive: boolean }[]> =
  {};
const tables: Record<string, typeof prisma.domain> = {
  sources: prisma.candidateSource as unknown as typeof prisma.domain,
  domains: prisma.domain,
  designations: prisma.designation as unknown as typeof prisma.domain,
};
// The company lists (A2) are tested in company-lists.test.ts.
const LIST_KEYS = RECRUITMENT_LISTS;
beforeEach(async () => {
  for (const list of LIST_KEYS) before[list] ??= await tables[list]!.findMany();
});
afterAll(async () => {
  for (const list of LIST_KEYS) {
    const rows = before[list] ?? [];
    await tables[list]!.deleteMany({ where: { id: { notIn: rows.map((r) => r.id) } } });
    for (const { id, name, sortOrder, isActive } of rows) {
      await tables[list]!.update({ where: { id }, data: { name, sortOrder, isActive } });
    }
  }
});

// ---------------------------------------------------------------------------
describe('who may', () => {
  it.each(['DEV-0004', 'DEV-0003'])('%s gets 403 on everything, audited', async (code) => {
    const item = await add('domains');
    const ids = (await items('domains')).map((i) => i.id);
    for (const r of [
      call('get', 'domains', undefined, code),
      call('post', 'domains', { name: unique('X') }, code),
      call('patch', `domains/${item.id}`, { name: 'X', seen: seen(item) }, code),
      call('put', 'domains/order', { seen: ids, order: [...ids].reverse() }, code),
    ]) {
      const res = await r;
      expect(res.status).toBe(403);
      expect((await auditOf(res)).map((a) => a.outcome)).toContain('DENIED');
    }
    expect((await items('domains')).map((i) => i.id)).toEqual(ids);
  });

  it.each([HR, ADMIN, 'DEV-0007'])('%s may read and add', async (code) => {
    const name = unique('Allowed');
    expect((await call('post', 'sources', { name }, code)).status).toBe(201);
    expect((await call('get', 'sources', undefined, code)).status).toBe(200);
  });

  it('needs sign-in; unknown lists and options are 404', async () => {
    expect((await request(app).get('/api/v1/lists/domains')).status).toBe(401);
    expect((await call('get', 'users')).status).toBe(404);
    expect((await call('post', 'nothing', { name: 'x' })).status).toBe(404);
    // Departments exist since A2, but they are a company list: Admin only.
    expect((await call('post', 'departments', { name: 'x' })).status).toBe(403);
    const body = { name: 'x', seen: { name: 'x', isActive: true } };
    expect((await call('patch', `domains/${randomUUID()}`, body)).status).toBe(404);
    expect((await call('patch', 'domains/abc', body)).status).toBe(404);
    const other = await add('sources');
    expect((await call('patch', `domains/${other.id}`, body)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('adding', () => {
  it.each(LIST_KEYS)('%s: added at the end, cleaned, audited', async (list) => {
    const name = unique('New');
    const res = await call('post', list, { name: `  ${name.replace(' ', '    ')} ` });
    expect(res.status).toBe(201);
    expect((res.body.data as ListItem[]).at(-1)).toMatchObject({
      name,
      isActive: true,
      locked: false,
    });
    expect(await auditOf(res)).toEqual([
      expect.objectContaining({ action: 'list.added', changes: { name } }),
    ]);
  });

  it('a new domain and designation can be chosen on a requisition at once', async () => {
    const domain = await add('domains');
    const designation = await add('designations');
    const options = await request(app)
      .get('/api/v1/requisitions/form-options')
      .set('X-Dev-User', 'DEV-0004');
    const names = (key: string) => options.body.data[key].map((o: { name: string }) => o.name);
    expect(names('domains')).toContain(domain.name);
    expect(names('jobRoles')).toContain(designation.name);
  });

  it('refuses the same name with other capitals or spaces, and says if it is hidden', async () => {
    const item = await add('sources');
    for (const name of [item.name.toUpperCase(), ` ${item.name.toLowerCase()}  `]) {
      const res = await call('post', 'sources', { name });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].message).toContain('already in the list');
    }
    await call('patch', `sources/${item.id}`, { isActive: false, seen: seen(item) });
    const res = await call('post', 'sources', { name: item.name });
    expect(res.body.error.details[0].message).toContain('hidden');
  });

  it.each([
    {},
    { name: '   ' },
    { name: 'x'.repeat(101) },
    { name: 'a\u0000b' },
    { name: 'a‮b' },
    { name: 5 },
  ])('refuses %j', async (body) => {
    expect((await call('post', 'domains', body)).status).toBe(400);
  });

  it('names in other scripts, or with only signs, work and get their own code', async () => {
    const id = randomUUID().slice(0, 6);
    for (const name of [`વેચાણ ${id}`, `बिक्री ${id}`, `C++ & C# ${id}`, `क्\u200dष ${id}`]) {
      expect((await call('post', 'domains', { name })).status).toBe(201);
    }
    expect((await call('post', 'domains', { name: 'વેચાણ' })).status).toBe(201);
    expect((await call('post', 'domains', { name: 'बिक्री' })).status).toBe(201);
  });

  it.each(['Not recorded old data', 'Employee referral'])(
    'a domain called "%s" does not get the system’s own code',
    async (name) => {
      expect((await call('post', 'domains', { name })).status).toBe(201);
      expect(await find('domains', name)).toMatchObject({ locked: false, isActive: true });
    },
  );

  it('the name of the "not recorded" choice cannot be added', async () => {
    const res = await call('post', 'sources', { name: 'not recorded (old data)' });
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('renaming, hiding and showing', () => {
  it('renames; capital letters of the same name may change; audited', async () => {
    const item = await add('designations', unique('old name'));
    const res = await call('patch', `designations/${item.id}`, {
      name: item.name.toUpperCase(),
      seen: seen(item),
    });
    expect(res.status).toBe(200);
    expect(await auditOf(res)).toEqual([
      expect.objectContaining({
        action: 'list.renamed',
        changes: { from: item.name, to: item.name.toUpperCase() },
      }),
    ]);
    const again = await find('designations', item.name.toUpperCase());
    expect(again.id).toBe(item.id);
    const same = { name: again.name, seen: seen(again) };
    expect((await call('patch', `designations/${item.id}`, same)).status).toBe(422);
    const other = await add('designations');
    const taken = { name: other.name.toLowerCase(), seen: seen(again) };
    expect((await call('patch', `designations/${item.id}`, taken)).status).toBe(400);
  });

  it('hidden: no longer offered, kept on old records, and can be shown again; audited', async () => {
    const item = await add('domains');
    const old = await prisma.requisition.findFirst({ select: { domainId: true } });
    const hide = await call('patch', `domains/${item.id}`, { isActive: false, seen: seen(item) });
    expect(hide.status).toBe(200);
    expect((await auditOf(hide)).map((a) => a.action)).toEqual(['list.hidden']);
    expect(await find('domains', item.name)).toMatchObject({ isActive: false });
    const options = await request(app)
      .get('/api/v1/requisitions/form-options')
      .set('X-Dev-User', 'DEV-0004');
    expect(JSON.stringify(options.body)).not.toContain(item.name);
    expect(await prisma.domain.findUnique({ where: { id: item.id } })).not.toBeNull();
    expect(old).toEqual(await prisma.requisition.findFirst({ select: { domainId: true } }));

    const hidden = await find('domains', item.name);
    const show = await call('patch', `domains/${item.id}`, { isActive: true, seen: seen(hidden) });
    expect(show.status).toBe(200);
    expect((await auditOf(show)).map((a) => a.action)).toEqual(['list.shown']);
    const twice = await call('patch', `domains/${item.id}`, {
      isActive: true,
      seen: { ...seen(hidden), isActive: true },
    });
    expect(twice.status).toBe(422);
  });

  it('"Employee Referral" cannot be renamed or hidden; referrals still use it', async () => {
    const item = await find('sources', 'Employee Referral');
    expect(item.locked).toBe(true);
    for (const change of [{ name: 'Friends' }, { isActive: false }]) {
      const res = await call('patch', `sources/${item.id}`, { ...change, seen: seen(item) });
      expect(res.status).toBe(422);
    }
    expect(await find('sources', 'Employee Referral')).toEqual(item);
  });

  it('the "not recorded" choices are not listed and cannot be changed', async () => {
    const row = await prisma.candidateSource.findUniqueOrThrow({
      where: { code: 'NOT_RECORDED_OLD_DATA' },
    });
    expect((await items('sources')).map((i) => i.id)).not.toContain(row.id);
    const res = await call('patch', `sources/${row.id}`, {
      isActive: true,
      seen: { name: row.name, isActive: false },
    });
    expect(res.status).toBe(404);
  });

  it('the last visible option cannot be hidden', async () => {
    const all = await items('designations');
    const [keep, ...rest] = all.filter((i) => i.isActive);
    for (const i of rest) {
      await prisma.designation.update({ where: { id: i.id }, data: { isActive: false } });
    }
    const res = await call('patch', `designations/${keep!.id}`, {
      isActive: false,
      seen: seen(keep!),
    });
    expect(res.status).toBe(422);
    for (const i of rest) {
      await prisma.designation.update({ where: { id: i.id }, data: { isActive: true } });
    }
  });

  it('an old screen is refused', async () => {
    const item = await add('sources');
    await call('patch', `sources/${item.id}`, { name: unique('Renamed'), seen: seen(item) });
    const late = await call('patch', `sources/${item.id}`, { isActive: false, seen: seen(item) });
    expect(late.status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('order', () => {
  it('is saved and used in the forms; audited', async () => {
    await add('domains');
    const ids = (await items('domains')).map((i) => i.id);
    const order = [ids.at(-1)!, ...ids.slice(0, -1)];
    const res = await call('put', 'domains/order', { seen: ids, order });
    expect(res.status).toBe(200);
    expect((await items('domains')).map((i) => i.id)).toEqual(order);
    expect((await auditOf(res)).map((a) => a.action)).toEqual(['list.reordered']);
    const options = await request(app)
      .get('/api/v1/requisitions/form-options')
      .set('X-Dev-User', 'DEV-0004');
    expect(options.body.data.domains[0].id).toBe(order[0]);
  });

  it('the "not recorded" choice stays last', async () => {
    const ids = (await items('sources')).map((i) => i.id);
    await call('put', 'sources/order', { seen: ids, order: [...ids].reverse() });
    const row = await prisma.candidateSource.findUniqueOrThrow({
      where: { code: 'NOT_RECORDED_OLD_DATA' },
    });
    expect(row.sortOrder).toBe(999);
  });

  it('refuses an old order, a missing, doubled or foreign option', async () => {
    const ids = (await items('domains')).map((i) => i.id);
    const put = (body: object) => call('put', 'domains/order', body);
    expect((await put({ seen: [...ids].reverse(), order: ids })).status).toBe(409);
    expect((await put({ seen: ids, order: ids.slice(1) })).status).toBe(400);
    expect((await put({ seen: ids, order: [ids[0], ...ids.slice(0, -1)] })).status).toBe(400);
    expect((await put({ seen: ids, order: [randomUUID(), ...ids.slice(1)] })).status).toBe(400);
    expect((await items('domains')).map((i) => i.id)).toEqual(ids);
  });
});

// ---------------------------------------------------------------------------
describe('at the same moment', () => {
  /** Holds the list's lock until every request waits for it. */
  async function collide(list: ListKey, calls: (() => request.Test)[]) {
    const { pending } = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`list:${list}`}, 0))`;
        const started = calls.map((c) => c().then());
        for (let waiting = 0; waiting < calls.length;) {
          await new Promise((done) => setTimeout(done, 50));
          const [row] = await tx.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
          waiting = row?.n ?? 0;
        }
        return { pending: started };
      },
      { timeout: 30_000 },
    );
    return (await Promise.all(pending)).map((r) => r.status).sort();
  }

  it('two people add the same name: once', async () => {
    const name = unique('Twice');
    const statuses = await collide('sources', [
      () => call('post', 'sources', { name }),
      () => call('post', 'sources', { name: name.toUpperCase() }, ADMIN),
    ]);
    expect(statuses).toEqual([201, 400]);
  });

  it('one renames while the other hides: one is told to reload', async () => {
    const item = await add('designations');
    const statuses = await collide('designations', [
      () => call('patch', `designations/${item.id}`, { name: unique('R'), seen: seen(item) }),
      () => call('patch', `designations/${item.id}`, { isActive: false, seen: seen(item) }, ADMIN),
    ]);
    expect(statuses).toEqual([200, 409]);
  });

  it('two people reorder: one is told to reload', async () => {
    const ids = (await items('domains')).map((i) => i.id);
    const swapped = [ids[1]!, ids[0]!, ...ids.slice(2)];
    const statuses = await collide('domains', [
      () => call('put', 'domains/order', { seen: ids, order: swapped }),
      () => call('put', 'domains/order', { seen: ids, order: [...ids].reverse() }, ADMIN),
    ]);
    expect(statuses).toEqual([200, 409]);
  });
});
