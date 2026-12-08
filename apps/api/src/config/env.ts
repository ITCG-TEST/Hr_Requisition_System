/**
 * Reads and checks environment variables ONCE at start-up.
 *
 * If something required is missing or malformed the server refuses to start
 * with a clear list of problems, instead of failing later in a confusing way.
 * Later levels add their variables (email, storage) to this schema.
 */
import { z } from 'zod';
import { AUTH_MODES } from '@hr/shared';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
    WEB_ORIGIN: z.url().default('http://localhost:5173'),
    DATABASE_URL: z
      .string({ error: 'DATABASE_URL is required' })
      .regex(/^postgres(ql)?:\/\//, 'DATABASE_URL must start with postgresql://'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // ---- Authentication (Level 5) ----
    AUTH_MODE: z.enum(AUTH_MODES).default('dev'),
    ENTRA_TENANT_ID: z.uuid('ENTRA_TENANT_ID must be the tenant (directory) ID, a GUID').optional(),
    ENTRA_API_CLIENT_ID: z
      .uuid('ENTRA_API_CLIENT_ID must be the API app registration ID, a GUID')
      .optional(),
    ENTRA_API_AUDIENCE: z.string().min(1).optional(),

    // ---- Microsoft Graph for the server (email later; SharePoint) ----
    GRAPH_CLIENT_ID: z.uuid('GRAPH_CLIENT_ID must be an app registration ID, a GUID').optional(),
    GRAPH_CLIENT_SECRET: z.string().min(1).optional(),

    // ---- Document storage (R2; SharePoint S1) ----
    STORAGE_PROVIDER: z.enum(['local', 'sharepoint']).default('local'),
    LOCAL_STORAGE_DIR: z.string().min(1).optional(),
    /** SharePoint may be in another tenant than sign-in; empty = ENTRA_TENANT_ID. */
    SHAREPOINT_TENANT_ID: z.uuid('SHAREPOINT_TENANT_ID must be a tenant ID, a GUID').optional(),
    /** Empty = GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET. */
    SHAREPOINT_CLIENT_ID: z
      .uuid('SHAREPOINT_CLIENT_ID must be an app registration ID, a GUID')
      .optional(),
    SHAREPOINT_CLIENT_SECRET: z.string().min(1).optional(),
    /** "contoso.sharepoint.com,<site collection id>,<web id>" */
    SHAREPOINT_SITE_ID: z
      .string()
      .regex(
        /^[a-z0-9.-]+\.sharepoint\.com,[0-9a-f-]{36},[0-9a-f-]{36}$/i,
        'SHAREPOINT_SITE_ID must look like company.sharepoint.com,<id>,<id>',
      )
      .optional(),
    /** Empty = the site's main document library ("Documents"). */
    SHAREPOINT_DRIVE_ID: z.string().min(1).optional(),
    SHAREPOINT_ROOT_FOLDER: z
      .string()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9 _-]{0,99}$/,
        'SHAREPOINT_ROOT_FOLDER: letters, digits, spaces, "-" and "_" only',
      )
      .default('HR-Recruitment-Documents'),

    // ---- Production (P1) ----
    /** The built web app (apps/web/dist) to serve from the API; empty = not served. */
    WEB_DIST_DIR: z.string().trim().min(1).optional(),

    // ---- Request limits (P1) ----
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(300),
    RATE_LIMIT_UPLOADS_PER_10_MIN: z.coerce.number().int().min(1).max(10_000).default(30),

    // ---- Email (Level 11) ----
    /** off = nothing is sent (emails stay queued); smtp-dev = local Mailpit; smtp; graph. */
    EMAIL_PROVIDER: z.enum(['off', 'smtp-dev', 'smtp', 'graph']).default('off'),
    SMTP_HOST: z.string().min(1).default('localhost'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    /** true = TLS from the start (port 465); false = STARTTLS when offered. */
    SMTP_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    /** The sender address (smtp). With graph: GRAPH_SENDER_MAILBOX. */
    EMAIL_FROM: z.email('EMAIL_FROM must be an email address').optional(),
    EMAIL_FROM_NAME: z.string().min(1).max(100).default('ITCG HR Recruitment'),
    /** The mailbox Graph sends from (needs Mail.Send for the SharePoint app). */
    GRAPH_SENDER_MAILBOX: z.email('GRAPH_SENDER_MAILBOX must be an email address').optional(),
    /** Emails queued longer ago than this are never sent (a backlog stays quiet). */
    EMAIL_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(720).default(72),
    /**
     * Test mode: only these addresses (comma-separated) receive emails; every other email
     * is marked "not sent". Empty = everyone (normal use).
     */
    EMAIL_ONLY_TO: z
      .string()
      .optional()
      .transform((s) =>
        s
          ? s
              .split(',')
              .map((a) => a.trim().toLowerCase())
              .filter(Boolean)
          : undefined,
      )
      .pipe(
        z.array(z.email('EMAIL_ONLY_TO: a comma-separated list of email addresses')).optional(),
      ),
    EMAIL_POLL_SECONDS: z.coerce.number().int().min(2).max(3600).default(15),
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'smtp-dev' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'smtp-dev (Mailpit) is for development only',
      });
    }
    if (env.EMAIL_PROVIDER === 'smtp' && !env.EMAIL_FROM) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'Required when EMAIL_PROVIDER=smtp',
      });
    }
    if (env.EMAIL_PROVIDER === 'graph') {
      const need: [string, unknown][] = [
        ['GRAPH_SENDER_MAILBOX', env.GRAPH_SENDER_MAILBOX],
        [
          'SHAREPOINT_TENANT_ID (or ENTRA_TENANT_ID)',
          env.SHAREPOINT_TENANT_ID ?? env.ENTRA_TENANT_ID,
        ],
        [
          'SHAREPOINT_CLIENT_ID (or GRAPH_CLIENT_ID)',
          env.SHAREPOINT_CLIENT_ID ?? env.GRAPH_CLIENT_ID,
        ],
        [
          'SHAREPOINT_CLIENT_SECRET (or GRAPH_CLIENT_SECRET)',
          env.SHAREPOINT_CLIENT_SECRET ?? env.GRAPH_CLIENT_SECRET,
        ],
      ];
      for (const [name, value] of need) {
        if (!value) {
          ctx.addIssue({
            code: 'custom',
            path: [name.split(' ')[0]!],
            message: `${name} is required when EMAIL_PROVIDER=graph`,
          });
        }
      }
    }
    if (env.STORAGE_PROVIDER === 'sharepoint') {
      const need: [string, unknown][] = [
        [
          'SHAREPOINT_TENANT_ID (or ENTRA_TENANT_ID)',
          env.SHAREPOINT_TENANT_ID ?? env.ENTRA_TENANT_ID,
        ],
        [
          'SHAREPOINT_CLIENT_ID (or GRAPH_CLIENT_ID)',
          env.SHAREPOINT_CLIENT_ID ?? env.GRAPH_CLIENT_ID,
        ],
        [
          'SHAREPOINT_CLIENT_SECRET (or GRAPH_CLIENT_SECRET)',
          env.SHAREPOINT_CLIENT_SECRET ?? env.GRAPH_CLIENT_SECRET,
        ],
        ['SHAREPOINT_SITE_ID', env.SHAREPOINT_SITE_ID],
      ];
      for (const [name, value] of need) {
        if (!value) {
          ctx.addIssue({
            code: 'custom',
            path: [name.split(' ')[0]!],
            message: `${name} is required when STORAGE_PROVIDER=sharepoint`,
          });
        }
      }
    }
    // Production runs behind HTTPS: sign-in, tokens and email links need it.
    if (
      env.NODE_ENV === 'production' &&
      new URL(env.WEB_ORIGIN).protocol !== 'https:' &&
      !['localhost', '127.0.0.1'].includes(new URL(env.WEB_ORIGIN).hostname)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEB_ORIGIN'],
        message: 'Must start with https:// when NODE_ENV=production',
      });
    }
    if (env.AUTH_MODE === 'dev' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_MODE'],
        message: 'AUTH_MODE=dev is not allowed when NODE_ENV=production (use entra)',
      });
    }
    if (env.AUTH_MODE === 'entra') {
      if (!env.ENTRA_TENANT_ID) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENTRA_TENANT_ID'],
          message: 'Required when AUTH_MODE=entra',
        });
      }
      if (!env.ENTRA_API_CLIENT_ID && !env.ENTRA_API_AUDIENCE) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENTRA_API_CLIENT_ID'],
          message: 'ENTRA_API_CLIENT_ID or ENTRA_API_AUDIENCE is required when AUTH_MODE=entra',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  override name = 'EnvError';
}

/** Validate `source` (defaults to process.env). Empty strings count as "not set". */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new EnvError(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
