/**
 * Open hiring opportunities (Module 3): published vacancies any employee may
 * recommend someone for. Shows only what the API sends: no salary or notes.
 */
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router';
import type { Opportunity } from '@hr/shared';
import { useAuth } from '../auth/AuthProvider';
import { buttonVariants } from '../components/ui/button';
import { Alert, Badge, Card, Spinner } from '../components/ui/display';
import { api } from '../lib/api';
import { formatExperience } from '../lib/format';

export function OpportunitiesPage() {
  const { can } = useAuth();
  const list = useQuery({
    queryKey: ['opportunities'],
    queryFn: () => api<Opportunity[]>('/opportunities'),
  });

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold">Open opportunities</h1>
          <p className="text-[15px] text-muted">
            Know someone suitable? Recommend them, even if no vacancy fits right now.
          </p>
        </div>
        {can('referral.create') ? (
          <Link to="/referrals/new" className={buttonVariants({ variant: 'outline' })}>
            General recommendation
          </Link>
        ) : null}
      </header>

      {list.isPending ? <Spinner /> : null}
      {list.isError ? (
        <Alert tone="danger">Could not load the vacancies. {list.error.message}</Alert>
      ) : null}
      {list.data?.length === 0 ? (
        <Card className="p-6 text-muted">
          There are no open vacancies at the moment. You can still make a general recommendation.
        </Card>
      ) : null}

      <ul className="grid gap-5 lg:grid-cols-2">
        {list.data?.map((o) => (
          <li key={o.id}>
            <Card className="flex h-full flex-col gap-4 p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{o.jobRole}</h2>
                  <p className="text-sm text-muted">
                    {o.domain} · {o.location}
                  </p>
                </div>
                <Badge tone="success">
                  {o.openPositions} {o.openPositions === 1 ? 'opening' : 'openings'}
                </Badge>
              </div>
              <p className="text-sm">
                {o.employmentType} · {formatExperience(o.minExperienceYears, o.maxExperienceYears)}{' '}
                experience
                {o.requestNo ? <span className="text-muted"> · {o.requestNo}</span> : null}
              </p>
              <ul aria-label="Required skills" className="flex flex-wrap gap-2">
                {o.requiredSkills.map((s) => (
                  <li
                    key={s}
                    className="rounded-full bg-primary-soft px-3 py-1 text-sm font-medium text-primary-ink"
                  >
                    {s}
                  </li>
                ))}
              </ul>
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-primary">
                  Job description
                  <ChevronDown
                    aria-hidden
                    className="ml-1 size-4 transition-transform group-open:rotate-180"
                  />
                </summary>
                <p className="text-sm leading-relaxed break-words whitespace-pre-line">
                  {o.jobDescription}
                </p>
              </details>
              {can('referral.create') ? (
                <Link
                  to={`/referrals/new?vacancy=${o.id}`}
                  className={buttonVariants({ className: 'mt-auto self-start' })}
                >
                  Recommend a candidate
                  <span className="sr-only"> for {o.jobRole}</span>
                </Link>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
