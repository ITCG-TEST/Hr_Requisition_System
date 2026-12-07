/**
 * Dropdown lists (Module 2, D1A; A2): add, rename, hide, show, reorder. HR sees the
 * recruitment lists; Admin also the company lists (departments, locations …).
 * The chosen list is in the address bar (?list=domains).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  addListItemSchema,
  canReorder,
  LIST_KEYS,
  listPermission,
  type ListItem,
  type ListKey,
} from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { Field, Input } from '../components/ui/form-controls';
import { api, ApiError } from '../lib/api';

const LABEL: Record<ListKey, string> = {
  sources: 'Sources',
  domains: 'Domains',
  designations: 'Designations',
  departments: 'Departments',
  locations: 'Locations',
  employmentTypes: 'Employment types',
  interviewTypes: 'Interview types',
  contactMethods: 'Contact methods',
  nonJoiningReasons: 'Reasons for not joining',
};
const USED_IN: Record<ListKey, string> = {
  sources: 'Where a candidate came from.',
  domains: 'Used on requisitions, referrals and candidates.',
  designations: 'Used as job roles on requisitions, and for employees.',
  departments: 'The departments employees belong to. Always shown A to Z.',
  locations: 'Offices: on requisitions, referrals and employees.',
  employmentTypes: 'Full time, contract … on requisitions.',
  interviewTypes: 'The kind of interview HR schedules.',
  contactMethods: 'How HR followed up with a candidate.',
  nonJoiningReasons: 'Why a selected candidate did not join.',
};

export function ListsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  // Only the lists this person may manage.
  const keys = LIST_KEYS.filter((k) => can(listPermission(k)));
  const raw = params.get('list');
  const list: ListKey = (keys as readonly string[]).includes(raw ?? '')
    ? (raw as ListKey)
    : (keys[0] ?? 'sources');

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold">Lists</h1>
        <p className="text-[15px] text-muted">The options people choose from in dropdowns.</p>
      </header>
      <div role="group" aria-label="List" className="flex flex-wrap gap-1.5">
        {keys.map((key) => (
          <Button
            key={key}
            size="sm"
            variant={key === list ? 'primary' : 'outline'}
            aria-pressed={key === list}
            className="rounded-full"
            onClick={() => setParams({ list: key })}
          >
            {LABEL[key]}
          </Button>
        ))}
      </div>
      {/* Starts fresh when another list is chosen. */}
      <ListEditor key={list} list={list} />
    </div>
  );
}

type Change =
  | { kind: 'add'; name: string }
  | { kind: 'rename'; item: ListItem; name: string }
  | { kind: 'visible'; item: ListItem; isActive: boolean }
  | { kind: 'order'; seen: string[]; order: string[] };

function send(list: ListKey, change: Change) {
  const path = `/lists/${list}`;
  const seen = (item: ListItem) => ({ name: item.name, isActive: item.isActive });
  switch (change.kind) {
    case 'add':
      return api<ListItem[]>(path, { method: 'POST', body: { name: change.name } });
    case 'rename':
      return api<ListItem[]>(`${path}/${change.item.id}`, {
        method: 'PATCH',
        body: { name: change.name, seen: seen(change.item) },
      });
    case 'visible':
      return api<ListItem[]>(`${path}/${change.item.id}`, {
        method: 'PATCH',
        body: { isActive: change.isActive, seen: seen(change.item) },
      });
    case 'order':
      return api<ListItem[]>(`${path}/order`, {
        method: 'PUT',
        body: { seen: change.seen, order: change.order },
      });
  }
}

function ListEditor({ list }: { list: ListKey }) {
  const queryClient = useQueryClient();
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [errors, setErrors] = useState<{ add?: string; rename?: string }>({});

  const query = useQuery({
    queryKey: ['lists', list],
    queryFn: () => api<ListItem[]>(`/lists/${list}`),
  });
  const save = useMutation({
    mutationFn: (change: Change) => send(list, change),
    onSuccess: async (items, change) => {
      queryClient.setQueryData(['lists', list], items);
      setErrors({});
      if (change.kind === 'add') setNewName('');
      if (change.kind === 'rename') setEditing(null);
      // Forms opened after this show the new options.
      await Promise.all(
        ['requisition-form-options', 'referral-form-options'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: async (err, change) => {
      if (!(err instanceof ApiError)) return;
      const message = err.details.find((d) => d.path === 'name')?.message;
      setErrors(message ? { [change.kind === 'add' ? 'add' : 'rename']: message } : {});
      // Someone else changed it: show the latest.
      if (err.status === 409) await queryClient.invalidateQueries({ queryKey: ['lists', list] });
    },
  });

  function submit(change: Change) {
    save.reset();
    if (change.kind === 'add' || change.kind === 'rename') {
      const check = addListItemSchema.safeParse({ name: change.name });
      if (!check.success) {
        const message = check.error.issues[0]?.message ?? 'Please write a name';
        setErrors({ [change.kind]: message });
        return;
      }
    }
    setErrors({});
    save.mutate(change);
  }

  if (query.isPending) return <Spinner />;
  if (query.isError) {
    return <Alert tone="danger">Could not load this list. {query.error.message}</Alert>;
  }
  const items = query.data;
  const busy = save.isPending;
  const general =
    save.error && !(save.error instanceof ApiError && save.error.details.length > 0)
      ? save.error.message
      : null;

  function move(index: number, by: -1 | 1) {
    const seen = items.map((i) => i.id);
    const order = [...seen];
    const [moved] = order.splice(index, 1);
    if (!moved) return;
    order.splice(index + by, 0, moved);
    submit({ kind: 'order', seen, order });
  }

  return (
    <Card>
      <form
        className="flex items-start gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit({ kind: 'add', name: newName });
        }}
      >
        <Field
          label="Add an option"
          error={errors.add}
          hint={USED_IN[list]}
          className="min-w-0 flex-1"
        >
          {(id, d, invalid) => (
            <Input
              id={id}
              maxLength={100}
              aria-describedby={d}
              aria-invalid={invalid}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" className="mt-[26px]" disabled={busy}>
          Add
        </Button>
      </form>
      {general ? (
        <div className="px-4 pb-4">
          <Alert tone="danger">{general}</Alert>
        </div>
      ) : null}

      <ul aria-label={LABEL[list]} className="divide-y divide-subtle border-t border-border">
        {items.map((item, i) =>
          editing?.id === item.id ? (
            <li key={item.id} className="p-4">
              <form
                className="flex flex-wrap items-start gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit({ kind: 'rename', item, name: editing.name });
                }}
              >
                <Field
                  label={`New name for ${item.name}`}
                  error={errors.rename}
                  hint="Old records will show the new name too."
                  className="min-w-0 flex-1 basis-60"
                >
                  {(id, d, invalid) => (
                    <Input
                      id={id}
                      autoFocus
                      maxLength={100}
                      aria-describedby={d}
                      aria-invalid={invalid}
                      value={editing.name}
                      onChange={(e) => setEditing({ id: item.id, name: e.target.value })}
                    />
                  )}
                </Field>
                <span className="flex gap-2 sm:mt-[26px]">
                  <Button type="submit" size="sm" disabled={busy}>
                    Save name
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setErrors({});
                      setEditing(null);
                    }}
                  >
                    Go back
                  </Button>
                </span>
              </form>
            </li>
          ) : (
            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
              <span className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-2">
                <span className={`font-medium break-words ${item.isActive ? '' : 'text-muted'}`}>
                  {item.name}
                </span>
                {item.isActive ? null : <Badge>Hidden</Badge>}
                {item.locked ? <Badge tone="info">Used by the system</Badge> : null}
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {canReorder(list) ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Move ${item.name} up`}
                      disabled={busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Move ${item.name} down`}
                      disabled={busy || i === items.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                  </>
                ) : null}
                {item.locked ? null : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Rename ${item.name}`}
                      disabled={busy}
                      onClick={() => {
                        save.reset();
                        setErrors({});
                        setEditing({ id: item.id, name: item.name });
                      }}
                    >
                      Rename
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`${item.isActive ? 'Hide' : 'Show'} ${item.name}`}
                      disabled={busy}
                      onClick={() => submit({ kind: 'visible', item, isActive: !item.isActive })}
                    >
                      {item.isActive ? 'Hide' : 'Show'}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ),
        )}
      </ul>
      <p className="border-t border-border p-4 text-[13px] text-muted">
        A hidden option is no longer offered. Records that already use it keep it.
      </p>
    </Card>
  );
}
