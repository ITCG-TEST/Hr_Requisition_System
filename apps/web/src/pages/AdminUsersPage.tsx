/**
 * Settings → Users (A1): everyone who may sign in, with search and filters in the
 * address bar. Admin and Super Admin only (admin.users).
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  ROLES,
  userListQuerySchema,
  type AdminUserItem,
  type AdminUserOptions,
  type Page,
} from '@hr/shared';
import { Button, buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';

const PAGE_SIZE = 25;
const KEYS = ['search', 'role', 'departmentId', 'status', 'page'] as const;
type Changes = Partial<Record<(typeof KEYS)[number], string | number | undefined>>;
export const ROLE_NAME: Record<(typeof ROLES)[number], string> = {
  EMPLOYEE: 'Employee',
  MANAGER: 'Manager',
  HR: 'HR',
  ADMIN: 'Admin',
  SUPER_ADMIN: 'Super Admin',
};

export function AdminUsersPage() {
  const [params, setParams] = useSearchParams();
  const parsed = userListQuerySchema.safeParse(
    Object.fromEntries([...params].filter(([, v]) => v !== '')),
  );
  const query = parsed.success ? parsed.data : userListQuerySchema.parse({});
  const toParams = (changes: Changes) => {
    const all: Changes = { ...query, page: 1, ...changes };
    const next = new URLSearchParams();
    for (const key of KEYS) {
      const value = all[key];
      const isDefault = (key === 'status' && value === 'active') || (key === 'page' && value === 1);
      if (value && !isDefault) next.set(key, String(value));
    }
    return next;
  };
  const apply = (changes: Changes) => setParams(toParams(changes));
  const apiParams = toParams({ page: query.page });
  apiParams.set('pageSize', String(PAGE_SIZE));

  const list = useQuery({
    queryKey: ['admin-users', apiParams.toString()],
    queryFn: () => api<Page<AdminUserItem>>(`/admin/users?${apiParams}`),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({
    queryKey: ['admin-users', 'options'],
    queryFn: () => api<AdminUserOptions>('/admin/users/options'),
  });
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold">Users</h1>
          <p className="text-[15px] text-muted">
            Everyone who may sign in. A person signs in with Microsoft once their account is here,
            with the same email.
          </p>
        </div>
        <Link to="/admin/users/new" className={buttonVariants({ variant: 'primary' })}>
          Add user
        </Link>
      </header>

      <Card>
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <form
            role="search"
            className="flex items-end gap-2 sm:col-span-2 xl:col-span-4"
            onSubmit={(e) => {
              e.preventDefault();
              apply({ search: String(new FormData(e.currentTarget).get('search') ?? '').trim() });
            }}
          >
            <Field label="Search" className="min-w-0 flex-1">
              {(id) => (
                <Input
                  key={query.search ?? ''}
                  id={id}
                  name="search"
                  maxLength={100}
                  defaultValue={query.search ?? ''}
                  placeholder="Name, employee code, email"
                />
              )}
            </Field>
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
          <Field label="Role">
            {(id) => (
              <Select
                id={id}
                value={query.role ?? ''}
                onChange={(e) => apply({ role: e.target.value })}
              >
                <option value="">All</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_NAME[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Department">
            {(id) => (
              <Select
                id={id}
                value={query.departmentId ?? ''}
                onChange={(e) => apply({ departmentId: e.target.value })}
              >
                <option value="">All</option>
                {options.data?.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Status">
            {(id) => (
              <Select
                id={id}
                value={query.status}
                onChange={(e) => apply({ status: e.target.value })}
              >
                <option value="active">Active</option>
                <option value="inactive">Deactivated</option>
                <option value="all">All</option>
              </Select>
            )}
          </Field>
        </div>

        {list.isPending ? (
          <div className="px-4">
            <Spinner />
          </div>
        ) : null}
        {list.isError ? (
          <div className="p-4">
            <Alert tone="danger">Could not load the users. {list.error.message}</Alert>
          </div>
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <p className="border-t border-border p-6 text-muted">No users match.</p>
        ) : null}
        {list.data && list.data.items.length > 0 ? (
          <>
            <div className="overflow-x-auto" role="region" aria-label="Users" tabIndex={0}>
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-y border-border text-[13px] text-muted">
                    {['Name', 'Department · Designation', 'Manager', 'Roles', 'Last sign-in'].map(
                      (h) => (
                        <th key={h} scope="col" className="px-3 py-3 font-semibold">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((u) => (
                    <tr key={u.id} className="border-b border-subtle text-sm hover:bg-subtle/60">
                      <td className="min-w-48 px-3 py-3">
                        <Link
                          to={`/admin/users/${u.id}`}
                          className="font-semibold break-words text-primary-ink underline-offset-4 hover:underline"
                        >
                          {u.fullName}
                        </Link>
                        <span className="block text-[13px] break-all text-muted">
                          {u.employeeCode} · {u.email}
                        </span>
                        {!u.isActive ? (
                          <span className="mt-1 block">
                            <Badge tone="neutral">Deactivated</Badge>
                          </span>
                        ) : null}
                      </td>
                      <td className="min-w-36 px-3 py-3">
                        {u.department ?? '–'}
                        {u.designation ? (
                          <span className="block text-[13px] text-muted">{u.designation}</span>
                        ) : null}
                      </td>
                      <td className="min-w-32 px-3 py-3">{u.manager ?? '–'}</td>
                      <td className="min-w-32 px-3 py-3">
                        <span className="flex flex-wrap gap-1">
                          {u.roles
                            .filter((r) => r !== 'EMPLOYEE' || u.roles.length === 1)
                            .map((r) => (
                              <Badge
                                key={r}
                                tone={r === 'ADMIN' || r === 'SUPER_ADMIN' ? 'warning' : 'info'}
                              >
                                {ROLE_NAME[r]}
                              </Badge>
                            ))}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-muted">
                        {u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Never'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav
              aria-label="Pages"
              className="flex items-center justify-between gap-3 p-4 text-sm text-muted"
            >
              <span>
                {list.data.total} user{list.data.total === 1 ? '' : 's'} · page {query.page} of{' '}
                {totalPages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.page <= 1}
                  onClick={() => apply({ page: query.page - 1 })}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.page >= totalPages}
                  onClick={() => apply({ page: query.page + 1 })}
                >
                  Next
                </Button>
              </span>
            </nav>
          </>
        ) : null}
      </Card>
    </div>
  );
}
