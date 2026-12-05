import {
  BadRequestException, Controller, DynamicModule, Get, HttpException, Inject,
  Module, Param, Req, Res, ServiceUnavailableException,
} from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Pool } from 'pg';
import { Contracts, type ContractServiceAuthority } from './contracts';

@Controller('internal/v1/contracts')
class AssignmentController {
  constructor(@Inject(Contracts) private readonly contracts: Contracts) {}

  @Get('assignments/:assignmentId')
  async assignment(@Req() request: IncomingMessage, @Param('assignmentId') id: string,
    @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader('Cache-Control', 'no-store');
    try {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
        throw new BadRequestException();
      }
      const row = await this.contracts.assignment(request, id);
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      if (row.assignmentId !== id ||
          [row.contractId, row.workerAccountId, row.publisherAccountId].some(value => typeof value !== 'string' || !uuid.test(value)) ||
          row.workerAccountId === row.publisherAccountId || row.state !== 'CONTRACT_ACCEPTED' ||
          !Number.isSafeInteger(row.revision) || row.revision < 1 ||
          !Number.isSafeInteger(row.acceptedContractRevision) || row.acceptedContractRevision < 1) {
        throw new Error('Inconsistent assignment context');
      }
      return {
        assignmentId: row.assignmentId, contractId: row.contractId,
        workerAccountId: row.workerAccountId, publisherAccountId: row.publisherAccountId,
        state: row.state, revision: row.revision,
        acceptedContractRevision: row.acceptedContractRevision,
      };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw new BadRequestException({ code: 'INVALID_ASSIGNMENT_ID', message: 'Invalid assignment identifier' });
      }
      if (error instanceof HttpException && error.getStatus() === 404) {
        throw new HttpException({ code: 'ASSIGNMENT_NOT_FOUND', message: 'Assignment not found' }, 404);
      }
      if (error instanceof HttpException && [401, 403, 503].includes(error.getStatus())) throw error;
      throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE', message: 'Assignment lookup unavailable' });
    }
  }
}

@Module({})
export class ContractHttpModule {
  static withOptions(options: { pool: Pool; authority: ContractServiceAuthority }): DynamicModule {
    if (typeof options.authority?.requireOperation !== 'function') {
      throw new Error('Contract HTTP service authorization is required');
    }
    return {
      module: ContractHttpModule,
      controllers: [AssignmentController],
      providers: [{ provide: Contracts, useFactory: () => new Contracts(options.pool, {
        async resolveAcceptedOffer() { throw new Error('Acceptance recording is not exposed by lookup transport'); },
      }, options.authority) }],
    };
  }
}
