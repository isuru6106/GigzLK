import { CrewController } from "./http.controller";
import { HttpAuthority, DomainGuard } from "./http-boundary";
import { DynamicModule, Module } from "@nestjs/common";
import { Pool } from "pg";
import { CrewAuthority, CrewStaffing } from "./staffing";
import { CrewGroups } from "./groups";
import { CrewAssignments } from "./assignments";
import { CrewProgress } from "./progress";
@Module({})
export class CrewModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: CrewModule,
      controllers: [CrewController],
      providers: [
        {
          provide: CrewStaffing,
          useFactory: () => new CrewStaffing(pool, new CrewAuthority()),
        },
        {
          provide: CrewGroups,
          useFactory: () => new CrewGroups(pool, new CrewAuthority()),
        },
        {
          provide: CrewAssignments,
          useFactory: () => new CrewAssignments(pool),
        },
        { provide: CrewProgress, useFactory: () => new CrewProgress(pool) },
        HttpAuthority,
        DomainGuard,
      ],
      exports: [CrewStaffing, CrewGroups, CrewAssignments, CrewProgress],
    };
  }
}
