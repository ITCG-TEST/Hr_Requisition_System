/**
 * Creates the Prisma client used to talk to PostgreSQL.
 *
 * Prisma 7 talks to the database through a "driver adapter": here the
 * official `pg` (node-postgres) driver, wrapped by @prisma/adapter-pg.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

export function createPrismaClient(connectionString = process.env['DATABASE_URL']): PrismaClient {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env at the repository root.');
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export type { PrismaClient };
