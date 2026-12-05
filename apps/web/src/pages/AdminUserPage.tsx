/**
 * Settings → Users → one user (A1): add a user, or change their details, manager,
 * roles and whether they may sign in. Shows only what the server allows: Admin and
 * Super Admin roles for a Super Admin, no deactivating yourself.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  userCreateSchema,
  userUpdateSchema,
  type AdminUserDetail,
  type AdminUserOptions,
  type Role,
} from '@hr/shared';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input, Select } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { ROLE_NAME } from './AdminUsersPage';
import { NotFoundPage } from './StatusPages';

export function AdminUserPage() {
  const { id } = useParams();
  const isNew = id === 'new' || id === undefined;
  const options = useQuery({
    queryKey: ['admin-users', 'options'],
    queryFn: () => api<AdminUserOptions>('/admin/users/options'),
  });
  const user = useQuery({
    queryKey: ['admin-users', 'one', id],
    queryFn: () => api<AdminUserDetail>(`/admin/users/${id}`),
    enabled: !isNew,
  });

  if (options.isPending || (!isNew && user.isPending)) return <Spinner />;
  if (user.isError) {
    if (user.error instanceof ApiError && user.error.status === 404) return <NotFoundPage />;
    return <Alert tone="danger">Could not load this user. {user.error.message}</Alert>;
  }
  if (options.isError) return <Alert tone="danger">Could not load the lists.</Alert>;
  // A new version from the server starts the form again (key).
  return (
    <UserForm key={user.data?.updatedAt ?? 'new'} user={user.data ?? null} options={options.data} />
  );
}

function UserForm({
  user: u,
  options,
}: {
  user: AdminUserDetail | null;
  options: AdminUserOptions;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({
    employeeCode: u?.employeeCode ?? '',
    fullName: u?.fullName ?? '',
    email: u?.email ?? '',
    departmentId: u?.departmentId ?? '',
    designationId: u?.designationId ?? '',
    locationId: u?.locationId ?? '',
    managerId: u?.managerId ?? '',
    managerChangeReason: '',
  });
  const [roles, setRoles] = useState<Role[]>(u?.roles ?? ['EMPLOYEE']);
  const [active, setActive] = useState(u?.isActive ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: string) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const managerChanged = u !== null && form.managerId !== (u.managerId ?? '');

  const save = useMutation({
    mutationFn: (body: object) =>
      u
        ? api<AdminUserDetail>(`/admin/users/${u.id}`, { method: 'PATCH', body })
        : api<AdminUserDetail>('/admin/users', { method: 'POST', body }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(['admin-users', 'one', saved.id], saved);
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      if (!u) void navigate(`/admin/users/${saved.id}`, { replace: true });
    },
    onError: async (err) => {
      if (!(err instanceof ApiError)) return;
      setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      if (err.status === 409 && u) {
        await queryClient.invalidateQueries({ queryKey: ['admin-users', 'one', u.id] });
      }
    },
  });

  function submit() {
    save.reset();
    const { employeeCode, managerChangeReason, ...rest } = form;
    const body = u
      ? { ...rest, roles, isActive: active, updatedAt: u.updatedAt, managerChangeReason }
      : { ...rest, employeeCode, roles };
    const check = (u ? userUpdateSchema : userCreateSchema).safeParse(body);
    if (!check.success) {
      // The first problem of each field (e.g. "write the code" before "letters only").
      const first: Record<string, string> = {};
      for (const i of check.error.issues) first[i.path.join('.')] ??= i.message;
      setErrors(first);
      return;
    }
    setErrors({});
    save.mutate(body);
  }

  const text = (key: string, label: string, extra: object = {}, required = false) => (
    <Field label={label} required={required} error={errors[key]}>
      {(id, d, invalid) => (
        <Input
          id={id}
          aria-describedby={d}
          aria-invalid={invalid}
          value={form[key] ?? ''}
          onChange={(e) => set(key)(e.target.value)}
          {...extra}
        />
      )}
    </Field>
  );
  const choose = (key: string, label: string, items: { id: string; name: string }[]) => (
    <Field label={label} error={errors[key]}>
      {(id, d, invalid) => (
        <Select
          id={id}
          aria-describedby={d}
          aria-invalid={invalid}
          value={form[key] ?? ''}
          onChange={(e) => set(key)(e.target.value)}
        >
          <option value="">None</option>
          {items
            .filter((i) => i.id !== u?.id)
            .map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
        </Select>
      )}
    </Field>
  );
  const linked = Boolean(u?.microsoftLinked);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link to="/admin/users" className="text-sm text-primary underline-offset-4 hover:underline">
        Back to users
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold break-words">{u ? u.fullName : 'Add a user'}</h1>
          <p className="text-[15px] text-muted">
            {u
              ? `${u.employeeCode} · ${u.microsoftLinked ? 'Microsoft account linked' : 'Microsoft account not linked yet'}${u.lastLoginAt ? ` · last sign-in ${formatDateTime(u.lastLoginAt)}` : ''}`
              : 'They can sign in with Microsoft once this account exists, using this email.'}
          </p>
        </div>
        {u && !u.isActive ? <Badge tone="neutral">Deactivated</Badge> : null}
      </header>

      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Card className="grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Details</h2>
          {u ? null : text('employeeCode', 'Employee code', { maxLength: 30 }, true)}
          {text('fullName', 'Full name', { maxLength: 150 }, true)}
          <div className="flex flex-col gap-1">
            {text('email', 'Email', { type: 'email', maxLength: 254, readOnly: linked }, true)}
            {linked ? (
              <p className="text-[13px] text-muted">
                Linked to Microsoft: the email cannot change.
              </p>
            ) : null}
          </div>
          {choose('departmentId', 'Department', options.departments)}
          {choose('designationId', 'Designation', options.designations)}
          {choose('locationId', 'Location', options.locations)}
          {choose('managerId', 'Reporting manager', options.managers)}
          {managerChanged ? (
            <div className="sm:col-span-2">
              {text('managerChangeReason', 'Why the manager changes (kept in the history)', {
                maxLength: 500,
              })}
            </div>
          ) : null}
        </Card>

        <Card className="flex flex-col gap-3 p-6">
          <h2 className="text-lg font-semibold">Roles</h2>
          <fieldset className="flex flex-wrap gap-x-6 gap-y-3">
            <legend className="sr-only">Roles</legend>
            {options.roles.map((r) => {
              const locked =
                r.code === 'EMPLOYEE' ||
                r.adminOnly ||
                (u?.isSelf === true && (r.code === 'ADMIN' || r.code === 'SUPER_ADMIN'));
              return (
                <label key={r.code} className="flex items-center gap-2 text-[15px]">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={roles.includes(r.code)}
                    disabled={locked}
                    onChange={(e) =>
                      setRoles((now) =>
                        e.target.checked ? [...now, r.code] : now.filter((x) => x !== r.code),
                      )
                    }
                  />
                  {ROLE_NAME[r.code]}
                </label>
              );
            })}
          </fieldset>
          <p className="text-[13px] text-muted">
            Everyone is an Employee.
            {options.roles.some((r) => r.adminOnly)
              ? ' Only a Super Admin gives or removes Admin and Super Admin.'
              : ''}
          </p>
        </Card>

        {u ? (
          <Card className="flex flex-col gap-3 p-6">
            <h2 className="text-lg font-semibold">Sign-in</h2>
            <label className="flex items-center gap-2 text-[15px]">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={active}
                disabled={u.isSelf}
                onChange={(e) => setActive(e.target.checked)}
              />
              May sign in (active)
            </label>
            {u.isSelf ? (
              <p className="text-[13px] text-muted">You cannot deactivate your own account.</p>
            ) : null}
            {u.waitingApprovals > 0 ? (
              <p className="text-[13px] text-muted">
                {u.waitingApprovals} requisition{u.waitingApprovals === 1 ? '' : 's'} wait
                {u.waitingApprovals === 1 ? 's' : ''} for this person’s approval: they cannot be
                deactivated until decided.
              </p>
            ) : null}
            {u.directReports > 0 ? (
              <p className="text-[13px] text-muted">
                {u.directReports} active person{u.directReports === 1 ? '' : 's'} report
                {u.directReports === 1 ? 's' : ''} to them.
              </p>
            ) : null}
          </Card>
        ) : null}

        {save.isError && !Object.keys(errors).length ? (
          <Alert tone="danger">{save.error.message}</Alert>
        ) : null}
        {save.isSuccess && u ? <Alert tone="info">Saved.</Alert> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : u ? 'Save changes' : 'Add user'}
          </Button>
          <Link to="/admin/users" className="self-center text-sm underline underline-offset-4">
            Cancel
          </Link>
        </div>
      </form>

      {u && u.managerHistory.length > 0 ? (
        <Card className="flex flex-col gap-3 p-6">
          <h2 className="text-lg font-semibold">Manager history</h2>
          <ol className="flex flex-col gap-3 text-sm">
            {u.managerHistory.map((h, i) => (
              <li key={`${h.at}-${i}`} className="flex flex-col">
                <span className="font-medium">
                  {h.from ?? 'No manager'} → {h.to ?? 'No manager'}
                </span>
                <span className="text-[13px] text-muted">
                  {[h.by, formatDateTime(h.at)].filter(Boolean).join(' · ')}
                  {h.reason ? ` · ${h.reason}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </div>
  );
}
