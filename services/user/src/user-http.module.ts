import {
  Body, Controller, DynamicModule, Get, Header, HttpCode, Inject, Module, Param, Post,
  Put, Req, BadRequestException, HttpException, ServiceUnavailableException,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { Pool } from 'pg';
import { Profiles, profileKind, type UserPrincipal } from './profiles';

export interface UserHttpAuthority {
  // Must validate the credential and current Auth state. Request IDs are not identity.
  authenticate(request: IncomingMessage): Promise<UserPrincipal>;
  // Must independently authenticate and authorize the service for eligibility lookup.
  requireEligibilityRead(request: IncomingMessage): Promise<void>;
  // Optional, separately scoped host binding. Service identity alone is not
  // delegated account authority. The wrapper must check before AND after read.
  withEligibilityAccount?<T>(request: IncomingMessage, accountId: string,
    read: () => Promise<T>): Promise<T>;
}
const authorityToken = Symbol('UserHttpAuthority');

@Controller('internal/v1/users')
class UserController {
  constructor(
    @Inject(Profiles) private readonly profiles: Profiles,
    @Inject(authorityToken) private readonly authority: UserHttpAuthority,
  ) {}

  private async authorize<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException && [401, 403, 503].includes(error.getStatus())) throw error;
      throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'Authentication unavailable' });
    }
  }

  @Get('me/profiles/:kind')
  @Header('Cache-Control', 'no-store')
  async own(@Req() request: IncomingMessage, @Param('kind') kind: string) {
    const principal = await this.authorize(() => this.authority.authenticate(request));
    return this.profiles.readOwn(principal, profileKind(kind));
  }

  @Put('me/profiles/:kind')
  @Header('Cache-Control', 'no-store')
  async save(@Req() request: IncomingMessage, @Param('kind') kind: string, @Body() body: unknown) {
    const principal = await this.authorize(() => this.authority.authenticate(request));
    return this.profiles.save(principal, profileKind(kind), body);
  }

  @Get('profiles/:accountId/:kind')
  @Header('Cache-Control', 'no-store')
  async visible(@Req() request: IncomingMessage, @Param('accountId') accountId: string,
    @Param('kind') kind: string) {
    await this.authorize(() => this.authority.authenticate(request));
    return this.profiles.readDiscoverable(accountId, profileKind(kind));
  }

  @Post('eligibility')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async eligibility(@Req() request: IncomingMessage, @Body() input: unknown) {
    await this.authorize(() => this.authority.requireEligibilityRead(request));
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== 2 || !Object.hasOwn(input, 'accountId') ||
        !Object.hasOwn(input, 'kind')) throw new BadRequestException('Invalid eligibility request');
    const body = input as { accountId: unknown; kind: unknown };
    if (typeof body.accountId !== 'string') throw new BadRequestException('Invalid account reference');
    const accountId = body.accountId, kind = profileKind(body.kind);
    const read = () => this.profiles.eligibility(accountId, kind);
    return this.authority.withEligibilityAccount
      ? this.authorize(() => this.authority.withEligibilityAccount!(request, accountId, read)) : read();
  }
}

@Module({})
export class UserHttpModule {
  static withOptions(options: { pool: Pool; authority: UserHttpAuthority }): DynamicModule {
    if (typeof options.authority?.authenticate !== 'function' ||
        typeof options.authority?.requireEligibilityRead !== 'function') {
      throw new Error('User HTTP authentication and eligibility authorization are required');
    }
    return {
      module: UserHttpModule,
      controllers: [UserController],
      providers: [
        { provide: Profiles, useFactory: () => new Profiles(options.pool) },
        { provide: authorityToken, useValue: options.authority },
      ],
      exports: [Profiles],
    };
  }
}
