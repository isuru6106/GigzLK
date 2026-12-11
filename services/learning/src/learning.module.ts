import { LearningController } from "./http.controller";
import { HttpAuthority, DomainGuard } from "./http-boundary";
import { DynamicModule, Module } from "@nestjs/common";
import { Pool } from "pg";
import { CatalogAuthority, LearningCatalog } from "./catalog";
import { LearnerAuthority, LearnerProgress } from "./progress";
import { LearningAssessments } from "./assessments";
import { LearningBadges } from "./badges";
import { CourseThumbnails } from "./media";

@Module({})
export class LearningModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: LearningModule,
      controllers: [LearningController],
      providers: [
        {
          provide: LearningCatalog,
          useFactory: () => new LearningCatalog(pool, new CatalogAuthority()),
        },
        {
          provide: LearnerProgress,
          useFactory: () => new LearnerProgress(pool, new LearnerAuthority()),
        },
        {
          provide: LearningAssessments,
          useFactory: () =>
            new LearningAssessments(
              pool,
              new CatalogAuthority(),
              new LearnerAuthority(),
            ),
        },
        { provide: LearningBadges, useFactory: () => new LearningBadges(pool) },
        {
          provide: CourseThumbnails,
          useFactory: () => new CourseThumbnails(pool),
        },
        HttpAuthority,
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
