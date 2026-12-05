import { DynamicModule, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { Contracts, type AcceptedOfferSource, type ContractServiceAuthority } from './contracts';

@Module({})
export class ContractModule {
  static withOptions(options: { pool: Pool; source: AcceptedOfferSource; authority: ContractServiceAuthority }): DynamicModule {
    if (typeof options.source?.resolveAcceptedOffer !== 'function' ||
        typeof options.authority?.requireOperation !== 'function') throw new Error('Contract trust adapters required');
    return {
      module: ContractModule,
      providers: [{ provide: Contracts, useFactory: () => new Contracts(options.pool, options.source, options.authority) }],
      exports: [Contracts],
    };
  }
}
