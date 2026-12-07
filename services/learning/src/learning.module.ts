import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { CatalogAuthority, LearningCatalog } from './catalog';
import { LearnerAuthority, LearnerProgress } from './progress';

@Module({})
export class LearningModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: LearningModule,
      providers: [
        { provide: LearningCatalog, useFactory: () => new LearningCatalog(pool, new CatalogAuthority()) },
        { provide: LearnerProgress, useFactory: () => new LearnerProgress(pool, new LearnerAuthority()) },
      ],
      exports: [LearningCatalog, LearnerProgress],
    };
  }
}
