/**
 * Level 4 — readiness against the REAL PostgreSQL (Docker, port 55432),
 * using the same Prisma check the server uses.
 */
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../src/db/client';
import { buildTestApp } from './helpers';

const prisma = createPrismaClient();
// Nothing listens on port 1, so this connection is refused immediately.
const unreachable = createPrismaClient('postgresql://nobody:nothing@127.0.0.1:1/none');

afterAll(async () => {
  await Promise.all([prisma.$disconnect(), unreachable.$disconnect()]);
});

describe('readiness with a real database', () => {
  it('is ready when PostgreSQL is up', async () => {
    const { app } = buildTestApp({
      checkDatabase: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.checks.database).toBe('up');
  });

  it('is NOT ready (503) when the database cannot be reached', async () => {
    const { app } = buildTestApp({
      checkDatabase: async () => {
        await unreachable.$queryRaw`SELECT 1`;
      },
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
});
