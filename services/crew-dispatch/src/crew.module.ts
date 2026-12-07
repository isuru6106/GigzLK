import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { CrewAuthority, CrewStaffing } from './staffing';
@Module({})
export class CrewModule {
  static withPool(pool:Pool):DynamicModule {
    return {module:CrewModule,providers:[{provide:CrewStaffing,useFactory:()=>new CrewStaffing(pool,new CrewAuthority())}],exports:[CrewStaffing]};
  }
}
