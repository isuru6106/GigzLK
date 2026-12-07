import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { CrewAuthority, CrewStaffing } from './staffing';
import { CrewGroups } from './groups';
import { CrewAssignments } from './assignments';
@Module({})
export class CrewModule {
  static withPool(pool:Pool):DynamicModule {
    return {module:CrewModule,providers:[
      {provide:CrewStaffing,useFactory:()=>new CrewStaffing(pool,new CrewAuthority())},
      {provide:CrewGroups,useFactory:()=>new CrewGroups(pool,new CrewAuthority())},
      {provide:CrewAssignments,useFactory:()=>new CrewAssignments(pool)},
    ],exports:[CrewStaffing,CrewGroups,CrewAssignments]};
  }
}
