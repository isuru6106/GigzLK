import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

@Injectable()
export class DatabaseService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is required');
    }

    const url = new URL(connectionString);
    const schema = url.searchParams.get('schema') ?? 'public';
    // Match pg: last URL options wins; absent/empty falls back to PGOPTIONS.
    const options = (
      url.searchParams.getAll('options').at(-1) ||
      process.env.PGOPTIONS ||
      ''
    ).trim();
    url.searchParams.set('options', `${options} -c TimeZone=UTC`.trim());

    super({
      adapter: new PrismaPg({ connectionString: url.href }, { schema }),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async checkReadiness(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
