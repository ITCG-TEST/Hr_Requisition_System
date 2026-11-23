/**
 * Level 4 — the HTTP foundation: health checks, response format, request IDs,
 * security headers, CORS and central error handling.
 * The app runs in memory (no port is opened) and the database is faked.
 */
import { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { APP_NAME } from '@hr/shared';
import { conflict } from '../../src/lib/errors';
import { buildTestApp, LEVEL, WEB_ORIGIN } from './helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Routes that exist only in tests, to trigger each kind of error. */
function testRoutes() {
  const router = Router();
  router.post('/echo', (req, res) => {
    res.json({ data: req.body as unknown });
  });
  router.post('/validate', (req, res) => {
    const body = z.object({ vacancyCount: z.number().int().min(1) }).parse(req.body);
    res.json({ data: body });
  });
  router.get('/conflict', () => {
    throw conflict('This requisition was changed by someone else. Reload and try again.');
  });
  router.get('/crash', () => {
    throw new Error('secret internal detail: connection string xyz');
  });
  router.get('/crash-async', async () => {
    await Promise.resolve();
    throw new Error('async failure');
  });
  return router;
}

describe('GET /api/v1/health (liveness)', () => {
  it('returns 200 with the standard { data } envelope', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.data).toMatchObject({ status: 'ok', service: APP_NAME });
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
  });

  it('does not touch the database', async () => {
    const { app } = buildTestApp({
      checkDatabase: () => Promise.reject(new Error('should not be called')),
    });
    expect((await request(app).get('/api/v1/health')).status).toBe(200);
  });
});

describe('GET /api/v1/health/ready (readiness)', () => {
  it('returns 200 when the database answers', async () => {
    const { app } = buildTestApp({ checkDatabase: async () => {} });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ready', checks: { database: 'up' } } });
  });

  it('returns 503 without leaking database details, and logs the real cause', async () => {
    const { app, logs } = buildTestApp({
      checkDatabase: () =>
        Promise.reject(new Error('password authentication failed for user "hr_app"')),
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Database is not reachable',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hr_app/);
    expect(JSON.stringify(logs)).toMatch(/password authentication failed/);
  });
});

describe('request IDs', () => {
  it('generates one per request and returns it in X-Request-Id', async () => {
    const { app } = buildTestApp();
    const a = await request(app).get('/api/v1/health');
    const b = await request(app).get('/api/v1/health');
    expect(a.headers['x-request-id']).toMatch(UUID);
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });

  it('keeps a safe caller-supplied ID', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health').set('X-Request-Id', 'lb-12345678');
    expect(res.headers['x-request-id']).toBe('lb-12345678');
  });

  it('replaces an unsafe caller-supplied ID', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v1/health')
      .set('X-Request-Id', 'bad id <script>alert(1)</script>');
    expect(res.headers['x-request-id']).toMatch(UUID);
  });
});

describe('security headers and CORS', () => {
  it('sets protective headers and hides the framework', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows the frontend origin', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health').set('Origin', WEB_ORIGIN);
    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not allow other websites', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example.com');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://evil.example.com');
  });
});

describe('error handling (standard { error } envelope)', () => {
  it('404 for an unknown endpoint, with the same request ID as the header', async () => {
    const { app } = buildTestApp();
    // Signed in: unknown endpoints are 404. (Signed out they are 401 — see auth tests.)
    const res = await request(app).get('/api/v1/does-not-exist').set('X-Dev-User', 'DEV-0004');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('400 INVALID_JSON for a malformed body', async () => {
    const { app } = buildTestApp({ extraRoutes: testRoutes() });
    const res = await request(app)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send('{"broken": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('413 PAYLOAD_TOO_LARGE above the 1 MB JSON limit', async () => {
    const { app } = buildTestApp({ extraRoutes: testRoutes() });
    const res = await request(app)
      .post('/api/v1/echo')
      .send({ text: 'x'.repeat(1_100_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('400 VALIDATION_ERROR lists each invalid field', async () => {
    const { app } = buildTestApp({ extraRoutes: testRoutes() });
    const res = await request(app).post('/api/v1/validate').send({ vacancyCount: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([{ path: 'vacancyCount', message: expect.any(String) }]);
  });

  it('expected errors (AppError) keep their status and message', async () => {
    const { app } = buildTestApp({ extraRoutes: testRoutes() });
    const res = await request(app).get('/api/v1/conflict');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'CONFLICT',
      message: 'This requisition was changed by someone else. Reload and try again.',
    });
  });

  it('unexpected errors return a generic 500 and are logged in full', async () => {
    const { app, logs } = buildTestApp({ extraRoutes: testRoutes() });
    const res = await request(app).get('/api/v1/crash');
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again later.',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/secret|stack|connection string/);
    const logged = logs.find((l) => l.level === LEVEL.error && l.msg === 'Unhandled error');
    expect(JSON.stringify(logged)).toMatch(/secret internal detail/);
  });

  it('errors thrown inside async routes are caught too', async () => {
    const { app } = buildTestApp({ extraRoutes: testRoutes() });
    const res = await request(app).get('/api/v1/crash-async');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });
});

describe('logging', () => {
  it('writes one line per request and never logs the Authorization header', async () => {
    const { app, logs, rawLogs } = buildTestApp();
    await request(app)
      .get('/api/v1/does-not-exist')
      .set('Authorization', 'Bearer super.secret.token');
    expect(logs.some((l) => l.level === LEVEL.warn)).toBe(true);
    expect(rawLogs()).not.toMatch(/super\.secret\.token/);
    expect(rawLogs()).toMatch(/\[redacted\]/);
  });

  it('skips routine health-check lines', async () => {
    const { app, logs } = buildTestApp();
    await request(app).get('/api/v1/health');
    expect(logs).toHaveLength(0);
  });
});
