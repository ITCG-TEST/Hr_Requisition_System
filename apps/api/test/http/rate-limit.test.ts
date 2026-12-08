/**
 * P1 — request limits: too many requests get 429 in the standard error format, each
 * person is counted on their own, uploads have their own smaller limit, and the health
 * check is never limited.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp, LEVEL } from './helpers';

const PATH = '/api/v1/auth/config';

describe('request limits', () => {
  it('refuses the request after the limit with 429, Retry-After and the standard body', async () => {
    const { app, logs } = buildTestApp({ rateLimits: { perMinute: 10, uploadsPer10Min: 100 } });
    for (let i = 0; i < 10; i++) {
      const ok = await request(app).get(PATH);
      expect(ok.status).toBe(200);
      expect(ok.headers.ratelimit).toBeDefined();
    }
    const res = await request(app).get(PATH);
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.body).toEqual({
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Please wait a minute and try again.',
        requestId: expect.any(String),
      },
    });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    const warn = logs.find((l) => l.msg === 'Too many requests');
    expect(warn?.level).toBe(LEVEL.warn);
  });

  it('counts each signed-in person on their own (one office address)', async () => {
    const { app } = buildTestApp({ rateLimits: { perMinute: 10, uploadsPer10Min: 100 } });
    for (let i = 0; i < 10; i++) {
      await request(app).get('/api/v1/auth/me').set('x-dev-user', 'DEV-0004');
    }
    const blocked = await request(app).get('/api/v1/auth/me').set('x-dev-user', 'DEV-0004');
    expect(blocked.status).toBe(429);
    const other = await request(app).get('/api/v1/auth/me').set('x-dev-user', 'DEV-0002');
    expect(other.status).not.toBe(429);
  });

  it('never stores the sign-in token in the log', async () => {
    const { app, rawLogs } = buildTestApp({ rateLimits: { perMinute: 10, uploadsPer10Min: 1 } });
    const token = 'Bearer secret-token-value-123';
    for (let i = 0; i < 12; i++) await request(app).get(PATH).set('authorization', token);
    expect(rawLogs()).toContain('Too many requests');
    expect(rawLogs()).not.toContain('secret-token-value-123');
  });

  it('uploads have their own smaller limit; reading is not affected by it', async () => {
    const { app } = buildTestApp({ rateLimits: { perMinute: 1000, uploadsPer10Min: 2 } });
    const up = () => request(app).post('/api/v1/imports').set('x-dev-user', 'DEV-0002');
    expect((await up()).status).not.toBe(429);
    expect((await up()).status).not.toBe(429);
    const third = await up();
    expect(third.status).toBe(429);
    expect(third.body.error.message).toBe(
      'Too many uploads. Please wait a few minutes and try again.',
    );
    const referral = await request(app).post('/api/v1/referrals').set('x-dev-user', 'DEV-0002');
    expect(referral.status).toBe(429); // same upload count for the person
    const read = await request(app).get('/api/v1/imports').set('x-dev-user', 'DEV-0002');
    expect(read.status).not.toBe(429);
  });

  it('the health check is never limited', async () => {
    const { app } = buildTestApp({ rateLimits: { perMinute: 10, uploadsPer10Min: 1 } });
    for (let i = 0; i < 15; i++) {
      expect((await request(app).get('/api/v1/health')).status).toBe(200);
    }
  });
});
