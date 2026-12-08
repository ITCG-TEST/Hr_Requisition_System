/** Level 4 — start-up configuration is validated before the server starts. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../../src/config/env';

const DATABASE_URL = 'postgresql://user:pass@localhost:55432/db';

describe('loadEnv', () => {
  it('applies safe defaults when only DATABASE_URL is given', () => {
    expect(loadEnv({ DATABASE_URL })).toEqual({
      NODE_ENV: 'development',
      API_PORT: 4100,
      WEB_ORIGIN: 'http://localhost:5173',
      DATABASE_URL,
      LOG_LEVEL: 'info',
      AUTH_MODE: 'dev',
      STORAGE_PROVIDER: 'local',
      SHAREPOINT_ROOT_FOLDER: 'HR-Recruitment-Documents',
      // Emails are off unless switched on (Level 11).
      EMAIL_PROVIDER: 'off',
      SMTP_HOST: 'localhost',
      SMTP_PORT: 1025,
      SMTP_SECURE: false,
      EMAIL_FROM_NAME: 'ITCG HR Recruitment',
      EMAIL_MAX_AGE_HOURS: 72,
      EMAIL_POLL_SECONDS: 15,
      RATE_LIMIT_PER_MINUTE: 300,
      RATE_LIMIT_UPLOADS_PER_10_MIN: 30,
    });
  });

  it('emails: Mailpit never in production; smtp needs a sender; graph needs a mailbox and the app', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL,
        NODE_ENV: 'production',
        AUTH_MODE: 'entra',
        ENTRA_TENANT_ID: '11111111-1111-4111-8111-111111111111',
        ENTRA_API_CLIENT_ID: '22222222-2222-4222-8222-222222222222',
        EMAIL_PROVIDER: 'smtp-dev',
      }),
    ).toThrow(/development only/);
    expect(() => loadEnv({ DATABASE_URL, EMAIL_PROVIDER: 'smtp' })).toThrow(/EMAIL_FROM/);
    expect(() => loadEnv({ DATABASE_URL, EMAIL_PROVIDER: 'graph' })).toThrow(
      /GRAPH_SENDER_MAILBOX/,
    );
    const graph = loadEnv({
      DATABASE_URL,
      EMAIL_PROVIDER: 'graph',
      GRAPH_SENDER_MAILBOX: 'hr-noreply@example.com',
      SHAREPOINT_TENANT_ID: '33333333-3333-4333-8333-333333333333',
      SHAREPOINT_CLIENT_ID: '44444444-4444-4444-8444-444444444444',
      SHAREPOINT_CLIENT_SECRET: 'x',
    });
    expect(graph.EMAIL_PROVIDER).toBe('graph');
    expect(loadEnv({ DATABASE_URL, SMTP_SECURE: 'true' }).SMTP_SECURE).toBe(true);
    expect(
      loadEnv({ DATABASE_URL, EMAIL_ONLY_TO: ' A@Example.com, b@example.com ' }).EMAIL_ONLY_TO,
    ).toEqual(['a@example.com', 'b@example.com']);
    expect(() => loadEnv({ DATABASE_URL, EMAIL_ONLY_TO: 'not-an-address' })).toThrow(
      /EMAIL_ONLY_TO/,
    );
  });

  it('converts API_PORT text to a number', () => {
    expect(loadEnv({ DATABASE_URL, API_PORT: '4100' }).API_PORT).toBe(4100);
  });

  it('treats an empty value as "not set"', () => {
    expect(loadEnv({ DATABASE_URL, API_PORT: '' }).API_PORT).toBe(4100);
  });

  it('refuses to start without DATABASE_URL, naming the variable', () => {
    expect(() => loadEnv({})).toThrow(EnvError);
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });

  it('refuses dev sign-in in production', () => {
    expect(() => loadEnv({ DATABASE_URL, NODE_ENV: 'production', AUTH_MODE: 'dev' })).toThrow(
      /AUTH_MODE=dev is not allowed/,
    );
    // Production also defaults to dev unless told otherwise, so it must be set explicitly.
    expect(() => loadEnv({ DATABASE_URL, NODE_ENV: 'production' })).toThrow(/AUTH_MODE/);
  });

  it('Microsoft sign-in needs the tenant and API IDs', () => {
    expect(() => loadEnv({ DATABASE_URL, AUTH_MODE: 'entra' })).toThrow(/ENTRA_TENANT_ID/);
    expect(() =>
      loadEnv({ DATABASE_URL, AUTH_MODE: 'entra', ENTRA_TENANT_ID: 'not-a-guid' }),
    ).toThrow(/GUID/);
    const env = loadEnv({
      DATABASE_URL,
      NODE_ENV: 'production',
      AUTH_MODE: 'entra',
      ENTRA_TENANT_ID: '11111111-2222-4333-8444-555555555555',
      ENTRA_API_CLIENT_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    expect(env.AUTH_MODE).toBe('entra');
  });

  it.each([
    ['API_PORT', 'abc'],
    ['API_PORT', '70000'],
    ['NODE_ENV', 'staging'],
    ['WEB_ORIGIN', 'not a url'],
    ['DATABASE_URL', 'mysql://localhost/db'],
    ['LOG_LEVEL', 'loud'],
    ['STORAGE_PROVIDER', 'sharepoint'],
  ])('rejects invalid %s=%s', (key, value) => {
    expect(() => loadEnv({ DATABASE_URL, [key]: value })).toThrow(new RegExp(key));
  });
});

describe('SharePoint storage settings (S1)', () => {
  const SITE =
    'company.sharepoint.com,11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222';
  const T = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const C = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it('accepts its own settings, or the general Microsoft ones', () => {
    const own = loadEnv({
      DATABASE_URL,
      STORAGE_PROVIDER: 'sharepoint',
      SHAREPOINT_TENANT_ID: T,
      SHAREPOINT_CLIENT_ID: C,
      SHAREPOINT_CLIENT_SECRET: 'x',
      SHAREPOINT_SITE_ID: SITE,
    });
    expect(own.SHAREPOINT_ROOT_FOLDER).toBe('HR-Recruitment-Documents');
    expect(() =>
      loadEnv({
        DATABASE_URL,
        STORAGE_PROVIDER: 'sharepoint',
        ENTRA_TENANT_ID: T,
        GRAPH_CLIENT_ID: C,
        GRAPH_CLIENT_SECRET: 'x',
        SHAREPOINT_SITE_ID: SITE,
      }),
    ).not.toThrow();
  });

  it('says exactly what is missing', () => {
    expect(() =>
      loadEnv({ DATABASE_URL, STORAGE_PROVIDER: 'sharepoint', SHAREPOINT_SITE_ID: SITE }),
    ).toThrow(/SHAREPOINT_CLIENT_SECRET \(or GRAPH_CLIENT_SECRET\) is required/);
  });

  it.each([
    ['SHAREPOINT_SITE_ID', 'https://company.sharepoint.com/sites/apps'],
    ['SHAREPOINT_ROOT_FOLDER', '../outside'],
    ['SHAREPOINT_CLIENT_ID', 'not-a-guid'],
  ])('rejects %s=%s', (key, value) => {
    expect(() => loadEnv({ DATABASE_URL, [key]: value })).toThrow(new RegExp(key));
  });
});

describe('production settings (P1)', () => {
  it('reads request limits and the web app folder; refuses nonsense limits', () => {
    const env = loadEnv({
      DATABASE_URL,
      RATE_LIMIT_PER_MINUTE: '600',
      RATE_LIMIT_UPLOADS_PER_10_MIN: '5',
      WEB_DIST_DIR: '../web/dist',
    });
    expect(env.RATE_LIMIT_PER_MINUTE).toBe(600);
    expect(env.RATE_LIMIT_UPLOADS_PER_10_MIN).toBe(5);
    expect(env.WEB_DIST_DIR).toBe('../web/dist');
    expect(() => loadEnv({ DATABASE_URL, RATE_LIMIT_PER_MINUTE: '0' })).toThrow(
      /RATE_LIMIT_PER_MINUTE/,
    );
    expect(() => loadEnv({ DATABASE_URL, RATE_LIMIT_UPLOADS_PER_10_MIN: 'lots' })).toThrow(
      /RATE_LIMIT_UPLOADS_PER_10_MIN/,
    );
  });
});

describe('production template (.env.production.example)', () => {
  const template = readFileSync(
    new URL('../../../../.env.production.example', import.meta.url),
    'utf8',
  );
  const filled = (overrides: Record<string, string> = {}) => {
    const env: Record<string, string> = {};
    for (const line of template.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m) env[m[1]!] = m[2]!;
    }
    const fake: Record<string, string> = {
      WEB_ORIGIN: 'https://hr.example.com',
      DATABASE_URL: 'postgresql://hr:secret@localhost:5432/hr_recruitment',
      ENTRA_TENANT_ID: '11111111-1111-4111-8111-111111111111',
      ENTRA_API_CLIENT_ID: '22222222-2222-4222-8222-222222222222',
      ENTRA_API_AUDIENCE: 'api://22222222-2222-4222-8222-222222222222',
      SHAREPOINT_TENANT_ID: '11111111-1111-4111-8111-111111111111',
      SHAREPOINT_CLIENT_ID: '33333333-3333-4333-8333-333333333333',
      SHAREPOINT_CLIENT_SECRET: 'made-up',
      SHAREPOINT_SITE_ID:
        'example.sharepoint.com,44444444-4444-4444-8444-444444444444,55555555-5555-4555-8555-555555555555',
      GRAPH_SENDER_MAILBOX: 'hr@example.com',
    };
    return { ...env, ...fake, ...overrides };
  };

  it('every <placeholder> filled in: a valid production setup', () => {
    expect(template).not.toMatch(/SECRET=[^<\n]/); // no real secret in the template
    const env = loadEnv(filled());
    expect(env).toMatchObject({
      NODE_ENV: 'production',
      AUTH_MODE: 'entra',
      STORAGE_PROVIDER: 'sharepoint',
      EMAIL_PROVIDER: 'graph',
      WEB_DIST_DIR: '../web/dist',
    });
  });

  it('production refuses a plain http address, but allows localhost for a trial run', () => {
    expect(() => loadEnv(filled({ WEB_ORIGIN: 'http://hr.example.com' }))).toThrow(
      /WEB_ORIGIN.*https/,
    );
    expect(loadEnv(filled({ WEB_ORIGIN: 'http://localhost:4100' })).WEB_ORIGIN).toBe(
      'http://localhost:4100',
    );
    expect(() => loadEnv(filled({ AUTH_MODE: 'dev' }))).toThrow(/AUTH_MODE=dev is not allowed/);
  });
});
