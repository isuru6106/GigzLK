import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import type {JobCatalogueContract} from './job-catalogue-validation';
import { ApplicationManagement, ApplicationSubmission, JobPublication } from './marketplace';

import { Offers } from './offers';
import type { OfferMutationAuthority } from './offer-mutation-authority';
import { JobDrafts } from './job-drafts';

@Module({})
export class MarketplaceModule {
  static withPool(pool: Pool, offerAuthority?: OfferMutationAuthority, catalogue?:JobCatalogueContract): DynamicModule {
    return {
      module: MarketplaceModule,
      providers: [
        { provide: JobDrafts, useFactory: () => new JobDrafts(pool) },
        { provide: Offers, useFactory: () => new Offers(pool, offerAuthority) },
        { provide: ApplicationManagement, useFactory: () => new ApplicationManagement(pool) },
        { provide: JobPublication, useFactory: () => new JobPublication(pool,catalogue) },
        { provide: ApplicationSubmission, useFactory: () => new ApplicationSubmission(pool) },
      ],
      exports: [JobPublication, ApplicationSubmission, ApplicationManagement, Offers, JobDrafts],
    };
  }
}
