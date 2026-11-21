/** Level 4 — start-up configuration is validated before the server starts. */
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
    });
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

  it.each([
    ['API_PORT', 'abc'],
    ['API_PORT', '70000'],
    ['NODE_ENV', 'staging'],
    ['WEB_ORIGIN', 'not a url'],
    ['DATABASE_URL', 'mysql://localhost/db'],
    ['LOG_LEVEL', 'loud'],
  ])('rejects invalid %s=%s', (key, value) => {
    expect(() => loadEnv({ DATABASE_URL, [key]: value })).toThrow(new RegExp(key));
  });
});
