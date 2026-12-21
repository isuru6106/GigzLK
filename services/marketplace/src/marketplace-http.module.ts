import {
  BadRequestException, Body, Controller, DynamicModule, Header, HttpException,
  Inject, Module, Param, Post, Req, Res, ServiceUnavailableException, Get, Query, Patch, HttpCode,
} from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'pg';
import type {JobCatalogueContract} from './job-catalogue-validation';
import {
  MarketplaceAccessVerifier, type MarketplaceAccessKeys, type MarketplaceWriteAuthority,
} from './marketplace-access';
import { MarketplaceModule } from './marketplace.module';
import { ApplicationManagement, ApplicationSubmission, JobPublication, type JobSearchFilters } from './marketplace';

import { Offers } from './offers';
import { JobDrafts } from './job-drafts';

import type { OfferMutationAuthority } from './offer-mutation-authority';

const writeAuthority = Symbol('MarketplaceWriteAuthority');

function budgetFilter(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) {
    throw new BadRequestException('Invalid budget filter');
  }
  return Number(value);
}

function exactBody(
  body: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== keys.length || !keys.every(key => Object.hasOwn(body, key))) {
    throw new BadRequestException('Invalid request body');
  }
  return body as Record<string, unknown>;
}

@Controller('internal/v1/marketplace/jobs')
class MarketplaceWriteController {
  constructor(
    @Inject(MarketplaceAccessVerifier) private readonly access: MarketplaceAccessVerifier,
    @Inject(writeAuthority) private readonly authority: MarketplaceWriteAuthority,
    @Inject(JobPublication) private readonly jobs: JobPublication,
    @Inject(ApplicationSubmission) private readonly applications: ApplicationSubmission,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: IncomingMessage, @Query() query: Record<string, unknown>) {
    const principal = await this.access.verifyAuthorization(request.headersDistinct.authorization ?? []);
    if (Object.keys(query).some(key => !['limit', 'after', 'q', 'minBudgetMinor', 'maxBudgetMinor', 'category', 'location', 'shiftType', 'sort'].includes(key)) ||
        (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) ||
        (query.after !== undefined && typeof query.after !== 'string') ||
        (query.q !== undefined && typeof query.q !== 'string') ||
        ['category','location','shiftType','sort'].some(key=>query[key] !== undefined && typeof query[key] !== 'string')) {
      throw new BadRequestException('Invalid pagination');
    }
    return this.jobs.list(principal, query.limit === undefined ? 20 : Number(query.limit),
      query.after as string | undefined, {
        q: query.q as string | undefined,
        minBudgetMinor: budgetFilter(query.minBudgetMinor),
        maxBudgetMinor: budgetFilter(query.maxBudgetMinor),
        ...(query.category === undefined ? {} : {category:query.category as string}),
        ...(query.location === undefined ? {} : {location:query.location as string}),
        ...(query.shiftType === undefined ? {} : {shiftType:query.shiftType as string}),
        ...(query.sort === undefined ? {} : {sort:query.sort as JobSearchFilters['sort']}),
      });
  }

  @Get(':jobId')
  @Header('Cache-Control', 'no-store')
  async read(@Req() request: IncomingMessage, @Param('jobId') jobId: string,
    @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader('Cache-Control', 'no-store');
    // Same authenticated discovery boundary as job listing, not an owner grant.
    const principal = await this.access.verifyAuthorization(request.headersDistinct.authorization ?? []);
    if (Object.keys(query).length) throw new BadRequestException('Unexpected job query');
    return this.jobs.read(principal, jobId);
  }

  @Post(':jobId/metadata')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async metadata(@Req() request: IncomingMessage, @Param('jobId') jobId: string, @Body() body: unknown) {
    const authorization = Object.freeze([...(request.headersDistinct.authorization ?? [])]);
    const principal = Object.freeze({ ...await this.access.verifyAuthorization(authorization) });
    const token = authorization[0].slice(7);
    const requireWrite = this.authority.requireWrite.bind(this.authority);
    const revalidate = async () => {
      const current = await this.access.verifyAuthorization(authorization);
      if (current.accountId !== principal.accountId || current.sessionId !== principal.sessionId ||
          current.audience !== principal.audience || current.expiresAt !== principal.expiresAt ||
          current.authenticatedAt !== principal.authenticatedAt) {
        throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      }
      try { await requireWrite(current, 'PUBLISH_JOB', token); }
      catch (error) {
        if (error instanceof HttpException && [401, 403, 503].includes(error.getStatus())) throw error;
        throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      }
    };
    await revalidate();
    const input = exactBody(body, ['expectedRevision', 'category', 'location', 'shiftType']);
    if (typeof input.expectedRevision !== 'number' || typeof input.category !== 'string' ||
        typeof input.location !== 'string' || typeof input.shiftType !== 'string') {
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    }
    return this.jobs.setMetadata(principal, jobId, input.expectedRevision, {
      category: input.category, location: input.location, shiftType: input.shiftType,
    }, revalidate);
  }

  @Patch(':jobId')
  @Header('Cache-Control', 'no-store')
  async edit(@Req() request: IncomingMessage, @Param('jobId') jobId: string, @Body() body: unknown) {
    const principal = await this.authorize(request, 'PUBLISH_JOB');
    const input = exactBody(body, ['expectedRevision', 'title', 'description', 'budgetMinor']);
    if (typeof input.expectedRevision !== 'number' || typeof input.title !== 'string' ||
        typeof input.description !== 'string' || typeof input.budgetMinor !== 'number') {
      throw new BadRequestException('Invalid job update');
    }
    return this.jobs.update(principal, jobId, {
      expectedRevision: input.expectedRevision, title: input.title,
      description: input.description, budgetMinor: input.budgetMinor,
    });
  }

  @Post(':jobId/close')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async close(@Req() request: IncomingMessage, @Param('jobId') jobId: string, @Body() body: unknown) {
    const principal = await this.authorize(request, 'PUBLISH_JOB');
    const input = exactBody(body, ['expectedRevision']);
    if (typeof input.expectedRevision !== 'number') throw new BadRequestException('Invalid revision');
    return this.jobs.close(principal, jobId, input.expectedRevision);
  }


  @Post()
  @Header('Cache-Control', 'no-store')
  async publish(@Req() request: IncomingMessage, @Body() body: unknown) {
    const principal = await this.authorize(request, 'PUBLISH_JOB');
    const { requestId, title, description, budgetMinor } =
      exactBody(body, ['requestId', 'title', 'description', 'budgetMinor']);
    if (typeof requestId !== 'string' || typeof title !== 'string' ||
        typeof description !== 'string' || typeof budgetMinor !== 'number') {
      throw new BadRequestException('Invalid job publication');
    }
    return this.jobs.publish(principal, { requestId, title, description, budgetMinor });
  }

  @Post(':jobId/applications')
  @Header('Cache-Control', 'no-store')
  async submit(
    @Req() request: IncomingMessage, @Param('jobId') jobId: string, @Body() body: unknown,
  ) {
    const principal = await this.authorize(request, 'SUBMIT_APPLICATION');
    const { message } = exactBody(body, ['message']);
    if (typeof message !== 'string') throw new BadRequestException('Invalid application');
    return this.applications.submit(principal, { jobId, message });
  }

  private async authorize(
    request: IncomingMessage,
    operation: Parameters<MarketplaceWriteAuthority['requireWrite']>[1],
  ) {
    return authorizeWrite(request, this.access, this.authority, operation);
  }
}

@Controller('internal/v1/marketplace/publisher/jobs')
class PublisherJobsController {
  constructor(
    @Inject(MarketplaceAccessVerifier) private readonly access: MarketplaceAccessVerifier,
    @Inject(writeAuthority) private readonly authority: MarketplaceWriteAuthority,
    @Inject(JobPublication) private readonly jobs: JobPublication,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: IncomingMessage, @Query() query: Record<string, unknown>) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'READ_OWN_JOBS');
    if (Object.keys(query).some(key => !['limit', 'after'].includes(key)) ||
        (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) ||
        (query.after !== undefined && typeof query.after !== 'string')) {
      throw new BadRequestException('Invalid pagination');
    }
    return this.jobs.listOwned(principal, query.limit === undefined ? 20 : Number(query.limit), query.after as string | undefined);
  }
}

@Controller('internal/v1/marketplace/job-drafts')
class JobDraftController {
  constructor(
    @Inject(MarketplaceAccessVerifier) private readonly access: MarketplaceAccessVerifier,
    @Inject(writeAuthority) private readonly authority: MarketplaceWriteAuthority,
    @Inject(JobDrafts) private readonly drafts: JobDrafts,
  ) {}

  private authorize(request: IncomingMessage) {
    // Draft reads and retries also require current Publisher authorization.
    return authorizeWrite(request, this.access, this.authority, 'PUBLISH_JOB');
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(@Req() request: IncomingMessage, @Body() body: unknown) {
    const principal = await this.authorize(request);
    const input = exactBody(body, ['requestId', 'title', 'description', 'budgetMinor']);
    if (typeof input.requestId !== 'string' || typeof input.title !== 'string' ||
        typeof input.description !== 'string' || typeof input.budgetMinor !== 'number') throw new BadRequestException('Invalid draft');
    return this.drafts.create(principal, { requestId: input.requestId, title: input.title,
      description: input.description, budgetMinor: input.budgetMinor });
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: IncomingMessage, @Query() query: Record<string, unknown>) {
    const principal = await this.authorize(request);
    if (Object.keys(query).some(key => !['limit', 'after'].includes(key)) ||
        (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) ||
        (query.after !== undefined && typeof query.after !== 'string')) throw new BadRequestException('Invalid draft pagination');
    return this.drafts.list(principal, query.limit === undefined ? 20 : Number(query.limit), query.after as string | undefined);
  }

  @Get(':draftId')
  @Header('Cache-Control', 'no-store')
  async read(@Req() request: IncomingMessage, @Param('draftId') id: string) {
    return this.drafts.read(await this.authorize(request), id);
  }

  @Patch(':draftId')
  @Header('Cache-Control', 'no-store')
  async edit(@Req() request: IncomingMessage, @Param('draftId') id: string, @Body() body: unknown) {
    const principal = await this.authorize(request);
    const input = exactBody(body, ['expectedRevision', 'title', 'description', 'budgetMinor']);
    if (typeof input.expectedRevision !== 'number' || typeof input.title !== 'string' ||
        typeof input.description !== 'string' || typeof input.budgetMinor !== 'number') throw new BadRequestException('Invalid draft');
    return this.drafts.edit(principal, id, input.expectedRevision, {
      title: input.title, description: input.description, budgetMinor: input.budgetMinor });
  }

  @Post(':draftId/publish')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async publish(@Req() request: IncomingMessage, @Param('draftId') id: string, @Body() body: unknown) {
    const principal = await this.authorize(request);
    const input = exactBody(body, ['expectedRevision']);
    if (typeof input.expectedRevision !== 'number') throw new BadRequestException('Invalid draft revision');
    return this.drafts.publish(principal, id, input.expectedRevision);
  }
}

@Controller('internal/v1/marketplace')
class ApplicationManagementController {
  constructor(
    @Inject(MarketplaceAccessVerifier) private readonly access: MarketplaceAccessVerifier,
    @Inject(writeAuthority) private readonly authority: MarketplaceWriteAuthority,
    @Inject(ApplicationManagement) private readonly applications: ApplicationManagement,
  ) {}

  private pagination(query: Record<string, unknown>) {
    if (Object.keys(query).some(key => !['limit', 'after'].includes(key)) ||
        (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) ||
        (query.after !== undefined && typeof query.after !== 'string')) throw new BadRequestException('Invalid pagination');
    return { limit: query.limit === undefined ? 20 : Number(query.limit), after: query.after as string | undefined };
  }

  @Get('applications/me')
  @Header('Cache-Control', 'no-store')
  async own(@Req() request: IncomingMessage, @Query() query: Record<string, unknown>) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'READ_APPLICATIONS');
    const { limit, after } = this.pagination(query);
    return this.applications.listOwn(principal, limit, after);
  }

  @Get('jobs/:jobId/applications')
  @Header('Cache-Control', 'no-store')
  async job(@Req() request: IncomingMessage, @Param('jobId') jobId: string, @Query() query: Record<string, unknown>) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'READ_APPLICATIONS');
    const { limit, after } = this.pagination(query);
    return this.applications.listForJob(principal, jobId, limit, after);
  }

  @Get('applications/:applicationId')
  @Header('Cache-Control', 'no-store')
  async read(@Req() request: IncomingMessage, @Param('applicationId') id: string, @Query() query: Record<string, unknown>) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'READ_APPLICATIONS');
    if (Object.keys(query).length) throw new BadRequestException('Unexpected application query');
    return this.applications.read(principal, id);
  }

  @Post('applications/:applicationId/withdraw')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async withdraw(@Req() request: IncomingMessage, @Param('applicationId') id: string, @Body() body: unknown) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'WITHDRAW_APPLICATION');
    const input = exactBody(body, ['expectedRevision']);
    if (typeof input.expectedRevision !== 'number') throw new BadRequestException('Invalid revision');
    return this.applications.transition(principal, id, input.expectedRevision, 'WITHDRAW');
  }

  @Post('applications/:applicationId/review')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async review(@Req() request: IncomingMessage, @Param('applicationId') id: string, @Body() body: unknown) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'REVIEW_APPLICATIONS');
    const input = exactBody(body, ['expectedRevision', 'action']);
    if (typeof input.expectedRevision !== 'number' ||
        (input.action !== 'SHORTLIST' && input.action !== 'REJECT')) throw new BadRequestException('Invalid review');
    return this.applications.transition(principal, id, input.expectedRevision, input.action);
  }
}

async function authorizeWrite(
  request: IncomingMessage, access: MarketplaceAccessVerifier, authority: MarketplaceWriteAuthority,
  operation: Parameters<MarketplaceWriteAuthority['requireWrite']>[1],
) {
  const principal = await access.verifyAuthorization(request.headersDistinct.authorization ?? []);
  try {
    await authority.requireWrite(principal, operation, request.headersDistinct.authorization![0].slice(7));
  } catch (error) {
    if (error instanceof HttpException && [401, 403, 503].includes(error.getStatus())) throw error;
    throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'Authentication unavailable' });
  }
  return principal;
}

@Controller('internal/v1/marketplace/offers')
class OffersController {
  constructor(
    @Inject(MarketplaceAccessVerifier) private readonly access: MarketplaceAccessVerifier,
    @Inject(writeAuthority) private readonly authority: MarketplaceWriteAuthority,
    @Inject(Offers) private readonly offers: Offers,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: IncomingMessage, @Query() query: Record<string, unknown>) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'READ_APPLICATIONS');
    if (Object.keys(query).some(key => !['limit', 'after'].includes(key)) ||
        (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(query.limit))) ||
        (query.after !== undefined && typeof query.after !== 'string')) {
      throw new BadRequestException('Invalid pagination');
    }
    return this.offers.listOwn(principal, query.limit === undefined ? 20 : Number(query.limit), query.after as string | undefined);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(@Req() request: IncomingMessage, @Body() body: unknown) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'REVIEW_APPLICATIONS');
    const input = exactBody(body, ['requestId', 'applicationId', 'expectedJobRevision',
      'expectedApplicationRevision', 'terms', 'grossMinor', 'currency', 'expiresAt']);
    if (typeof input.requestId !== 'string' || typeof input.applicationId !== 'string' ||
        typeof input.expectedJobRevision !== 'number' || typeof input.expectedApplicationRevision !== 'number' ||
        typeof input.terms !== 'string' || typeof input.grossMinor !== 'string' ||
        input.currency !== 'LKR' || typeof input.expiresAt !== 'string') throw new BadRequestException('Invalid offer');
    return this.offers.create(principal, {
      requestId: input.requestId, applicationId: input.applicationId,
      expectedJobRevision: input.expectedJobRevision, expectedApplicationRevision: input.expectedApplicationRevision,
      terms: input.terms, grossMinor: input.grossMinor, currency: input.currency, expiresAt: input.expiresAt,
    });
  }

  @Get(':offerId')
  @Header('Cache-Control', 'no-store')
  async read(@Req() request: IncomingMessage, @Param('offerId') offerId: string) {
    const principal = await authorizeWrite(request, this.access, this.authority, 'READ_APPLICATIONS');
    return this.offers.read(principal, offerId);
  }

  @Post(':offerId/decision')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async decide(@Req() request: IncomingMessage, @Param('offerId') offerId: string, @Body() body: unknown) {
    const input = exactBody(body, ['expectedRevision', 'action']);
    if (typeof input.expectedRevision !== 'number' ||
        (input.action !== 'ACCEPT' && input.action !== 'DECLINE')) throw new BadRequestException('Invalid decision');
    const principal = await authorizeWrite(request, this.access, this.authority,
      input.action === 'ACCEPT' ? 'SUBMIT_APPLICATION' : 'WITHDRAW_APPLICATION');
    return this.offers.decide(principal, offerId, input.expectedRevision, input.action);
  }
}

@Module({})
export class MarketplaceHttpModule {
  static withOptions(options: {
    jobCatalogue?:JobCatalogueContract;
    pool: Pool;
    issuer: string;
    keys: MarketplaceAccessKeys;
    writeAuthority: MarketplaceWriteAuthority;
    offerAuthority?: OfferMutationAuthority;
  }): DynamicModule {
    if (typeof options.keys?.get !== 'function' ||
        typeof options.writeAuthority?.requireWrite !== 'function') {
      throw new Error('Marketplace Auth keys and write authority are required');
    }
    return {
      module: MarketplaceHttpModule,
      imports: [MarketplaceModule.withPool(options.pool, options.offerAuthority, options.jobCatalogue)],
      controllers: [MarketplaceWriteController, PublisherJobsController, ApplicationManagementController, OffersController, JobDraftController],
      providers: [
        { provide: MarketplaceAccessVerifier, useValue: new MarketplaceAccessVerifier(options.issuer, options.keys) },
        { provide: writeAuthority, useValue: options.writeAuthority },
      ],
    };
  }
}
