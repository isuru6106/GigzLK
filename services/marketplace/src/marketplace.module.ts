import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { ApplicationManagement, ApplicationSubmission, JobPublication } from './marketplace';

@Module({})
export class MarketplaceModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: MarketplaceModule,
      providers: [
        { provide: ApplicationManagement, useFactory: () => new ApplicationManagement(pool) },
        { provide: JobPublication, useFactory: () => new JobPublication(pool) },
        { provide: ApplicationSubmission, useFactory: () => new ApplicationSubmission(pool) },
      ],
      exports: [JobPublication, ApplicationSubmission, ApplicationManagement],
    };
  }
}
