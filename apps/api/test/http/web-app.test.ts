/**
 * P1 — the API serving the built web app: pages get index.html (never cached),
 * fingerprinted files are cached, a missing file is a plain 404, the API is untouched,
 * and the security policy lets the page talk to Microsoft sign-in and nothing else.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { webAppRouter } from '../../src/http/web-app';
import { buildTestApp } from './helpers';

const dist = mkdtempSync(join(tmpdir(), 'hr-web-dist-'));
mkdirSync(join(dist, 'assets'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>HR</title><div id="root"></div>');
writeFileSync(join(dist, 'assets', 'index-abc123.js'), 'console.log(1)');
writeFileSync(join(dist, 'itcg-logo.png'), 'png');
afterAll(() => rmSync(dist, { recursive: true, force: true }));

describe('serving the web app', () => {
  const { app } = buildTestApp({ webDist: dist });

  it('any page address gets index.html, not cached', async () => {
    for (const path of ['/', '/candidates/123', '/admin/templates/X']) {
      const res = await request(app).get(path).set('accept', 'text/html');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.text).toContain('<div id="root">');
    }
  });

  it('fingerprinted files are cached for a year; other files for an hour', async () => {
    const js = await request(app).get('/assets/index-abc123.js');
    expect(js.status).toBe(200);
    expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const logo = await request(app).get('/itcg-logo.png');
    expect(logo.status).toBe(200);
    expect(logo.headers['cache-control']).toBe('public, max-age=3600');
  });

  it('a missing file is a plain 404, not the page', async () => {
    const res = await request(app).get('/assets/index-old.js').set('accept', 'text/html');
    expect(res.status).toBe(404);
    expect(res.text).toBe('');
  });

  it('API addresses are never answered with the page', async () => {
    const health = await request(app).get('/api/v1/health').set('accept', 'text/html');
    expect(health.headers['content-type']).toMatch(/json/);
    const missing = await request(app)
      .get('/api/v1/no-such-thing')
      .set('accept', 'text/html')
      .set('x-dev-user', 'DEV-0002');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('the security policy allows Microsoft sign-in and nothing else outside', async () => {
    const csp = (await request(app).get('/').set('accept', 'text/html')).headers[
      'content-security-policy'
    ] as string;
    expect(csp).toContain("connect-src 'self' https://login.microsoftonline.com");
    expect(csp).toContain("frame-src 'self' https://login.microsoftonline.com");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
  });

  it('a folder without index.html is refused at start', () => {
    expect(() => webAppRouter(join(dist, 'assets'))).toThrow(/index.html not found/);
  });
});

describe('without WEB_DIST_DIR', () => {
  it('page addresses are not served (a separate web server does that)', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/candidates').set('accept', 'text/html');
    expect(res.status).toBe(404);
  });
});
