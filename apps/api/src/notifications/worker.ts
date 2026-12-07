/**
 * The email worker (Level 11): sends the emails waiting in the outbox.
 *
 * - Picks up to `batch` waiting emails whose time has come, oldest first. Rows are
 *   claimed with FOR UPDATE SKIP LOCKED, so two servers never send the same email.
 * - An email claimed but never finished (the server stopped) is picked up again after
 *   10 minutes.
 * - Queued longer ago than `maxAgeHours`: never sent (DEAD), so a backlog stays quiet.
 * - A template that is switched off: not sent (DEAD).
 * - Test mode (EMAIL_ONLY_TO): only the listed addresses receive emails; the rest DEAD.
 * - Failure: tried again after 1, 5, 30, 120 minutes; after 5 attempts, or when the
 *   address is refused for good: DEAD. Every attempt is written to notification_logs.
 */
import type { PrismaClient } from '../db/client';
import type { Logger } from '../lib/logger';
import { MailError, type Mailer } from './mailer';
import { renderEmail } from './render';

const RETRY_MINUTES = [1, 5, 30, 120];
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
const STUCK_MINUTES = 10;

export interface WorkerOptions {
  webOrigin: string;
  maxAgeHours: number;
  /** Test mode: only these addresses receive emails (lower case). */
  onlyTo?: string[] | undefined;
  batch?: number;
  now?: () => Date;
}

export interface RunResult {
  sent: number;
  failed: number;
  dead: number;
}

export function createEmailWorker(
  prisma: PrismaClient,
  mailer: Mailer,
  options: WorkerOptions,
  log?: Pick<Logger, 'info' | 'warn' | 'error'>,
) {
  const now = options.now ?? (() => new Date());
  const batch = options.batch ?? 20;

  /** Claims the waiting emails whose time has come (and stuck ones). */
  async function claim() {
    const at = now();
    const stuckBefore = new Date(at.getTime() - STUCK_MINUTES * 60_000);
    return prisma.$queryRaw<{ id: string }[]>`
      UPDATE notification_outbox SET status = 'PROCESSING', locked_at = ${at}, updated_at = ${at}
       WHERE id IN (
         SELECT id FROM notification_outbox
          WHERE (status IN ('PENDING', 'FAILED') AND next_attempt_at <= ${at})
             OR (status = 'PROCESSING' AND locked_at < ${stuckBefore})
          ORDER BY created_at
          LIMIT ${batch}
          FOR UPDATE SKIP LOCKED)
      RETURNING id`;
  }

  async function finish(
    id: string,
    attempt: number,
    status: 'SENT' | 'FAILED' | 'DEAD',
    extra: { messageId?: string | null; error?: string; nextAttemptAt?: Date },
  ) {
    const at = now();
    await prisma.$transaction([
      prisma.notificationOutbox.update({
        where: { id },
        data: {
          status,
          attempts: attempt,
          lockedAt: null,
          lastError: extra.error ?? null,
          ...(status === 'SENT' ? { sentAt: at, providerMessageId: extra.messageId ?? null } : {}),
          ...(extra.nextAttemptAt ? { nextAttemptAt: extra.nextAttemptAt } : {}),
        },
      }),
      prisma.notificationLog.create({
        data: {
          outboxId: id,
          attemptNo: attempt,
          status,
          providerMessageId: extra.messageId ?? null,
          error: extra.error ?? null,
          attemptedAt: at,
        },
      }),
    ]);
  }

  /** One round: sends what is due. Returns what happened. */
  async function runOnce(): Promise<RunResult> {
    const result: RunResult = { sent: 0, failed: 0, dead: 0 };
    const claimed = await claim();
    for (const { id } of claimed) {
      const email = await prisma.notificationOutbox.findUniqueOrThrow({
        where: { id },
        include: { template: true },
      });
      const attempt = email.attempts + 1;
      const age = now().getTime() - email.createdAt.getTime();
      if (age > options.maxAgeHours * 3_600_000) {
        await finish(id, attempt, 'DEAD', {
          error: `Not sent: queued more than ${options.maxAgeHours} hours ago`,
        });
        result.dead += 1;
        continue;
      }
      if (options.onlyTo && !options.onlyTo.includes(email.recipientEmail.toLowerCase())) {
        await finish(id, attempt, 'DEAD', {
          error: 'Not sent: test mode (the address is not in EMAIL_ONLY_TO)',
        });
        result.dead += 1;
        continue;
      }
      if (!email.template.isActive) {
        await finish(id, attempt, 'DEAD', { error: 'Not sent: the template is switched off' });
        result.dead += 1;
        continue;
      }
      try {
        const message = renderEmail(
          email.template,
          email.payload as Record<string, unknown>,
          options.webOrigin,
        );
        const sent = await mailer.send({ to: email.recipientEmail, ...message });
        await finish(id, attempt, 'SENT', { messageId: sent.messageId });
        result.sent += 1;
      } catch (err) {
        const retry = err instanceof MailError ? err.retry : true;
        const error = err instanceof MailError ? err.message : 'Could not send';
        if (!retry || attempt >= MAX_ATTEMPTS) {
          await finish(id, attempt, 'DEAD', { error });
          result.dead += 1;
          log?.error({ outboxId: id, attempt, error }, 'Email not sent; giving up');
        } else {
          const wait = RETRY_MINUTES[attempt - 1]! * 60_000;
          await finish(id, attempt, 'FAILED', {
            error,
            nextAttemptAt: new Date(now().getTime() + wait),
          });
          result.failed += 1;
          log?.warn({ outboxId: id, attempt, error }, 'Email not sent; will try again');
        }
      }
    }
    return result;
  }

  let timer: NodeJS.Timeout | null = null;
  let running = false;
  return {
    runOnce,
    /** Looks every `seconds`; one round at a time. */
    start(seconds: number) {
      const tick = async () => {
        if (running) return;
        running = true;
        try {
          const r = await runOnce();
          if (r.sent || r.failed || r.dead) log?.info(r, 'Emails processed');
        } catch (err) {
          log?.error({ err }, 'Email worker round failed');
        } finally {
          running = false;
        }
      };
      timer = setInterval(() => void tick(), seconds * 1000);
      void tick();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
