import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { ApplicationSubmission, JobPublication } from './marketplace';

@Module({})
export class MarketplaceModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: MarketplaceModule,
      providers: [
        { provide: JobPublication, useFactory: () => new JobPublication(pool) },
        { provide: ApplicationSubmission, useFactory: () => new ApplicationSubmission(pool) },
      ],
      exports: [JobPublication, ApplicationSubmission],
    };
  }
}
