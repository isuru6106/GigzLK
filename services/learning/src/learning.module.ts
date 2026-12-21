import { LearningController } from "./http.controller";
import { HttpAuthority, DomainGuard } from "./http-boundary";
import { DynamicModule, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { NestInterceptor } from '@nestjs/common';
import { Pool } from "pg";
import { CatalogAuthority, LearningCatalog } from "./catalog";
import { LearnerAuthority, LearnerProgress, type ProgressReadLocks } from "./progress";
import { LearningAssessments } from "./assessments";
import { LearningBadges } from "./badges";
import { CourseThumbnails } from "./media";
import type { ReviewedLearningComposition } from './reviewed-composition';

@Module({})
export class LearningModule {
  static withPool(pool: Pool, composition?: ReviewedLearningComposition & { readInterceptor?: NestInterceptor; readLocks?: ProgressReadLocks }): DynamicModule {
    composition?.assertCurrent();
    const catalog = composition?.catalog ?? new CatalogAuthority();
    const learner = composition?.learner ?? new LearnerAuthority();
    return {
      module: LearningModule,
      controllers: [LearningController],
      providers: [
        ...(composition?.readInterceptor ? [{ provide: APP_INTERCEPTOR, useValue: composition.readInterceptor }] : []),
        {
          provide: LearningCatalog,
          useFactory: () => new LearningCatalog(pool, catalog),
        },
        {
          provide: LearnerProgress,
          useFactory: () => new LearnerProgress(pool, learner, composition?.readLocks),
        },
        {
          provide: LearningAssessments,
          useFactory: () =>
            new LearningAssessments(
              pool,
              catalog,
              learner,
            ),
        },
        { provide: LearningBadges, useFactory: () => new LearningBadges(pool, learner, catalog) },
        {
          provide: CourseThumbnails,
          useFactory: () => new CourseThumbnails(pool, catalog, composition?.storage),
        },
        composition ? { provide: HttpAuthority, useValue: composition.http } : HttpAuthority,
        DomainGuard,
      ],
      exports: [
        LearningCatalog,
        LearnerProgress,
        LearningAssessments,
        LearningBadges,
        CourseThumbnails,
      ],
    };
  }
}
