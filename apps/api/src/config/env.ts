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

    // ---- Document storage (R2) ----
    STORAGE_PROVIDER: z.enum(['local', 'sharepoint']).default('local'),
    LOCAL_STORAGE_DIR: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE_PROVIDER === 'sharepoint') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_PROVIDER'],
        message: 'SharePoint storage is not built yet (use local)',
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
