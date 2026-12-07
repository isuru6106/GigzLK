import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { CatalogAuthority, LearningCatalog } from './catalog';

@Module({})
export class LearningModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: LearningModule,
      providers: [{ provide: LearningCatalog, useFactory: () => new LearningCatalog(pool, new CatalogAuthority()) }],
      exports: [LearningCatalog],
    };
  }
}
