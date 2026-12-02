/** Level 9A — adding real people (e.g. POC accounts) from a local file. Test database. */
import { describe, expect, it } from 'vitest';
import { applyLocalUsers, type LocalUsersFile } from '../../src/admin/local-users';
import { testPrisma as prisma } from '../http/helpers';

const file = (): LocalUsersFile => ({
  users: [
    {
      employeeCode: 'T9A-0001',
      fullName: 'T9A Employee',
      email: 'T9A.Employee@Example.com',
      designation: 'SOFTWARE_ENGINEER',
      roles: ['EMPLOYEE'],
      manager: 'T9A-0002',
    },
    {
      employeeCode: 'T9A-0002',
      fullName: 'T9A Manager',
      email: 't9a.manager@example.com',
      designation: 'ENGINEERING_MANAGER',
      roles: ['EMPLOYEE', 'MANAGER'],
    },
    {
      employeeCode: 'T9A-0003',
      fullName: 'T9A HR',
      email: 't9a.hr@example.com',
      designation: 'HR_EXECUTIVE',
      roles: ['EMPLOYEE', 'HR'],
    },
  ],
});

async function load(code: string) {
  return prisma.user.findUniqueOrThrow({
    where: { employeeCode: code },
    include: { roles: { include: { role: true } }, manager: true },
  });
}

describe('local users file', () => {
  it('adds the people with exactly their roles and reporting manager; email stored lower-case', async () => {
    await applyLocalUsers(prisma, file());
    const employee = await load('T9A-0001');
    expect(employee.email).toBe('t9a.employee@example.com');
    expect(employee.roles.map((r) => r.role.code)).toEqual(['EMPLOYEE']);
    expect(employee.manager?.employeeCode).toBe('T9A-0002');
    const hr = await load('T9A-0003');
    expect(hr.roles.map((r) => r.role.code).sort()).toEqual(['EMPLOYEE', 'HR']);
  });

  it('is safe to run again, and role changes in the file are applied', async () => {
    await applyLocalUsers(prisma, file());
    const changed = file();
    changed.users[2]!.roles = ['EMPLOYEE'];
    await applyLocalUsers(prisma, changed);
    expect((await load('T9A-0003')).roles.map((r) => r.role.code)).toEqual(['EMPLOYEE']);
    expect(await prisma.user.count({ where: { employeeCode: { startsWith: 'T9A-' } } })).toBe(3);
  });

  it('saves nothing if any line is wrong', async () => {
    const bad = file();
    bad.users[0]!.employeeCode = 'T9A-0009';
    bad.users[0]!.email = 't9a.new@example.com';
    bad.users[1]!.designation = 'NO_SUCH_DESIGNATION';
    await expect(applyLocalUsers(prisma, bad)).rejects.toThrow(/unknown designation/);
    expect(await prisma.user.findUnique({ where: { employeeCode: 'T9A-0009' } })).toBeNull();
  });

  it('refuses an email that already belongs to someone else', async () => {
    const clash = file();
    clash.users[0]!.employeeCode = 'T9A-0010';
    clash.users[0]!.email = 'employee@dev.example.com';
    await expect(applyLocalUsers(prisma, clash)).rejects.toThrow(/already belongs to DEV-0004/);
  });

  it('checks the file itself: duplicates, own manager, unknown role', async () => {
    const dup = file();
    dup.users[1]!.employeeCode = 'T9A-0001';
    await expect(applyLocalUsers(prisma, dup)).rejects.toThrow(/Listed twice/);
    const self = file();
    self.users[1]!.manager = 'T9A-0002';
    await expect(applyLocalUsers(prisma, self)).rejects.toThrow(/own manager/);
    const role = file();
    role.users[0]!.roles = ['SUPERUSER' as never];
    await expect(applyLocalUsers(prisma, role)).rejects.toThrow();
  });

  it('adds the departments, designations and branches listed, and sets each branch', async () => {
    const withLists: LocalUsersFile = {
      departments: [{ code: 'T9A-SALES', name: 'T9A Sales' }],
      designations: [{ code: 'T9A_BDE', name: 'T9A Business Development Executive' }],
      locations: [{ code: 'T9A-BRANCH', name: 'T9A Branch' }],
      users: [
        {
          employeeCode: 'T9A-0020',
          fullName: 'T9A Branch Person',
          email: 't9a.branch@example.com',
          designation: 'T9A_BDE',
          department: 'T9A-SALES',
          location: 'T9A-BRANCH',
          roles: ['EMPLOYEE'],
        },
      ],
    };
    await applyLocalUsers(prisma, withLists);
    const u = await prisma.user.findUniqueOrThrow({
      where: { employeeCode: 'T9A-0020' },
      include: { department: true, designation: true, location: true },
    });
    expect([u.department?.name, u.designation?.name, u.location?.name]).toEqual([
      'T9A Sales',
      'T9A Business Development Executive',
      'T9A Branch',
    ]);
    // Again with a new name: renamed by code, nothing added twice.
    withLists.locations![0]!.name = 'T9A Branch Renamed';
    await applyLocalUsers(prisma, withLists);
    expect(await prisma.location.count({ where: { code: 'T9A-BRANCH' } })).toBe(1);
    expect((await prisma.location.findUniqueOrThrow({ where: { code: 'T9A-BRANCH' } })).name).toBe(
      'T9A Branch Renamed',
    );
  });

  it('refuses an unknown branch, and the same list item twice; saves nothing', async () => {
    const bad: LocalUsersFile = {
      departments: [{ code: 'T9A-NEW', name: 'T9A New Department' }],
      users: [
        {
          employeeCode: 'T9A-0021',
          fullName: 'T9A Nowhere',
          email: 't9a.nowhere@example.com',
          designation: 'SOFTWARE_ENGINEER',
          location: 'NO-SUCH-BRANCH',
          roles: ['EMPLOYEE'],
        },
      ],
    };
    await expect(applyLocalUsers(prisma, bad)).rejects.toThrow(/unknown location code/);
    expect(await prisma.department.findUnique({ where: { code: 'T9A-NEW' } })).toBeNull();
    const twice: LocalUsersFile = {
      ...bad,
      designations: [
        { code: 'T9A_X', name: 'T9A Same' },
        { code: 'T9A_Y', name: 't9a same' },
      ],
    };
    await expect(applyLocalUsers(prisma, twice)).rejects.toThrow(/Listed twice/);
  });
});
