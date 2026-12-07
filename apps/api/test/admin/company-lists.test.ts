/** A2 — the company lists: departments, locations and the other dropdowns (test database). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { ListItem, ListKey } from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const ADMIN = 'DEV-0001';
const HR = 'DEV-0002';
const call = (
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  body?: object,
  code = ADMIN,
) => {
  const r = request(app)[method](`/api/v1/lists/${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
const items = async (list: ListKey) => (await call('get', list)).body.data as ListItem[];
const TAG = `A2 ${randomUUID().slice(0, 6)}`;
const COMPANY: ListKey[] = [
  'departments',
  'locations',
  'employmentTypes',
  'interviewTypes',
  'contactMethods',
  'nonJoiningReasons',
];

afterAll(async () => {
  // Only what these tests added (nothing refers to it).
  const name = { startsWith: TAG };
  await prisma.department.deleteMany({ where: { name } });
  await prisma.location.deleteMany({ where: { name } });
  await prisma.employmentType.deleteMany({ where: { name } });
  await prisma.interviewType.deleteMany({ where: { name } });
  await prisma.contactMethod.deleteMany({ where: { name } });
  await prisma.nonJoiningReason.deleteMany({ where: { name } });
});

describe('who may', () => {
  it('Admin and Super Admin manage the company lists; HR keeps only the recruitment lists', async () => {
    for (const list of COMPANY) {
      expect((await call('get', list, undefined, HR)).status, list).toBe(403);
      expect((await call('get', list)).status, list).toBe(200);
      expect((await call('get', list, undefined, 'DEV-0007')).status, list).toBe(200);
    }
    expect((await call('get', 'sources', undefined, HR)).status).toBe(200);
    expect((await call('get', 'departments', undefined, 'DEV-0004')).status).toBe(403);
    expect((await call('get', 'nothing')).status).toBe(404);
  });
});

describe('each company list', () => {
  it.each(COMPANY)('%s: add, rename, hide, show — audited', async (list) => {
    const name = `${TAG} ${list}`;
    const added = await call('post', list, { name });
    expect(added.status).toBe(201);
    let item = (added.body.data as ListItem[]).find((i) => i.name === name)!;
    expect(item.isActive).toBe(true);
    const renamed = await call('patch', `${list}/${item.id}`, {
      name: `${name} 2`,
      seen: { name: item.name, isActive: true },
    });
    expect(renamed.status).toBe(200);
    item = (renamed.body.data as ListItem[]).find((i) => i.id === item.id)!;
    const hidden = await call('patch', `${list}/${item.id}`, {
      isActive: false,
      seen: { name: item.name, isActive: true },
    });
    expect((hidden.body.data as ListItem[]).find((i) => i.id === item.id)!.isActive).toBe(false);
    // Twice the same name: refused, whatever the capitals.
    const twice = await call('post', list, { name: `${name} 2`.toUpperCase() });
    expect(twice.status).toBe(400);
    expect(
      await prisma.auditLog.count({
        where: { entityId: item.id, action: { in: ['list.added', 'list.renamed', 'list.hidden'] } },
      }),
    ).toBe(3);
  });
});

describe('order', () => {
  it('departments are always A to Z and cannot be reordered; other lists can', async () => {
    await call('post', 'departments', { name: `${TAG} Zeta` });
    await call('post', 'departments', { name: `${TAG} Alpha` });
    const names = (await items('departments')).map((i) => i.name);
    // Alphabetical as the database sorts: Alpha before Zeta, whatever was added first.
    expect(names.indexOf(`${TAG} Alpha`)).toBeLessThan(names.indexOf(`${TAG} Zeta`));
    const ids = (await items('departments')).map((i) => i.id);
    const moved = await call('put', 'departments/order', { seen: ids, order: [...ids].reverse() });
    expect(moved.status).toBe(422);
    expect(moved.body.error.message).toBe('Departments are always listed A to Z.');

    const types = (await items('interviewTypes')).map((i) => i.id);
    const swapped = [types[1]!, types[0]!, ...types.slice(2)];
    const reordered = await call('put', 'interviewTypes/order', { seen: types, order: swapped });
    expect(reordered.status).toBe(200);
    expect((reordered.body.data as ListItem[]).map((i) => i.id)).toEqual(swapped);
    await call('put', 'interviewTypes/order', { seen: swapped, order: types });
  });

  it('the old-data reason is never shown or offered', async () => {
    const reasons = await items('nonJoiningReasons');
    expect(reasons.map((r) => r.name)).not.toContain('Reason not recorded (old data)');
  });
});
