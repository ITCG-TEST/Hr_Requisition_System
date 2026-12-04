/**
 * One referral's way through the stages (R7): the date each stage was reached, how it
 * ended, and the days taken. On the HR referral page.
 */
import { REFERRAL_STAGES, type ReferralTimeline } from '@hr/shared';
import {
  formatDay,
  formatDays,
  REFERRAL_RESULT_LABEL,
  REFERRAL_RESULT_TONE,
  REFERRAL_STAGE_LABEL,
} from '../lib/format';
import { cn } from '../lib/utils';
import { Badge, Card } from './ui/display';

export function ReferralStages({ timeline }: { timeline: ReferralTimeline }) {
  const { stages, closed, days } = timeline;
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Timeline</h2>
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {closed ? (
            <Badge tone={REFERRAL_RESULT_TONE[closed.result]}>
              {REFERRAL_RESULT_LABEL[closed.result]}
            </Badge>
          ) : null}
          <span>{formatDays(days, !closed)}</span>
        </span>
      </div>
      <ol aria-label="Stages" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {REFERRAL_STAGES.map((s) => (
          <li
            key={s}
            className={cn(
              'flex flex-col gap-0.5 rounded-lg border px-3 py-2',
              stages[s] ? 'border-primary/40 bg-primary-soft/40' : 'border-border text-muted',
            )}
          >
            <span className="text-[13px]">{REFERRAL_STAGE_LABEL[s]}</span>
            <span className="text-sm font-semibold">{stages[s] ? formatDay(stages[s]) : '–'}</span>
          </li>
        ))}
        <li
          className={cn(
            'flex flex-col gap-0.5 rounded-lg border px-3 py-2',
            closed ? 'border-primary/40 bg-primary-soft/40' : 'border-border text-muted',
          )}
        >
          <span className="text-[13px]">Closed</span>
          <span className="text-sm font-semibold">{closed ? formatDay(closed.at) : 'Open'}</span>
        </li>
      </ol>
    </Card>
  );
}
