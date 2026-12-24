import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { Pool } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly client: PrismaClient;
  // One service-owned pool for Prisma and explicitly composed recovery drivers.
  // Exposing it does not install an accepting attachment or grant authority.
  readonly pool: Pool;

  constructor() {
    let connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is required');
    }

    try {
      const url = new URL(connectionString);
      if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
        throw new Error();
      }
      // PrismaPg serializes timestamp clock text assuming a UTC session.
      // Match pg: last URL options wins; empty/absent values inherit PGOPTIONS.
      // Preserve effective settings and enforce UTC last on every connection.
      const startupOptions =
        url.searchParams.getAll('options').at(-1) ||
        process.env.PGOPTIONS?.trim();
      const options = [startupOptions, '-c TimeZone=UTC'];
      url.searchParams.set('options', options.filter(Boolean).join(' '));
      connectionString = url.toString();
    } catch {
      throw new Error('DATABASE_URL must be a PostgreSQL URL');
    }

    this.pool = new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 2000,
      query_timeout: 2000,
      statement_timeout: 2000,
    });
    try {
      const adapter = new PrismaPg(this.pool, { disposeExternalPool: false });
      this.client = new PrismaClient({ adapter });
    } catch (error) {
      void this.pool.end().catch(() => {});
      throw error;
    }
  }

  async checkReadiness(): Promise<void> {
    await this.client.$queryRaw`SELECT "id" FROM "Account" LIMIT 0`;
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.$disconnect();
    } finally {
      await this.pool.end();
    }
  }
}
