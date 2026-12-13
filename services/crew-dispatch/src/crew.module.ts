import { CrewController } from "./http.controller";
import { HttpAuthority, DomainGuard } from "./http-boundary";
import { DynamicModule, Module } from "@nestjs/common";
import { Pool } from "pg";
import { CrewAuthority, CrewStaffing } from "./staffing";
import { CrewGroups } from "./groups";
import { CrewAssignments } from "./assignments";
import { CrewProgress } from "./progress";
import type { ReviewedCrewComposition } from './reviewed-composition';
@Module({})
export class CrewModule {
  static withPool(pool: Pool, composition?: ReviewedCrewComposition): DynamicModule {
    composition?.assertCurrent();
    const authority = composition?.authority ?? new CrewAuthority();
    return {
      module: CrewModule,
      controllers: [CrewController],
      providers: [
        {
          provide: CrewStaffing,
          useFactory: () => new CrewStaffing(pool, authority),
        },
        {
          provide: CrewGroups,
          useFactory: () => new CrewGroups(pool, authority),
        },
        {
          provide: CrewAssignments,
          useFactory: () => new CrewAssignments(pool),
        },
        { provide: CrewProgress, useFactory: () => new CrewProgress(pool, authority) },
        composition ? { provide: HttpAuthority, useValue: composition.http } : HttpAuthority,
        DomainGuard,
      ],
      exports: [CrewStaffing, CrewGroups, CrewAssignments, CrewProgress],
    };
  }
}
