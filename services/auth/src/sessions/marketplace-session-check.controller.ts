import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import { InternalAuthHttpService } from '../service-auth/internal-auth-http.service';
import { MarketplaceSessionStateService } from './marketplace-session-state.service';

@Controller('internal/v1/auth/session')
export class MarketplaceSessionCheckController {
  constructor(
    private readonly internalAuth: InternalAuthHttpService,
    private readonly accessKeys: AccessSigningKeyService,
    private readonly sessions: MarketplaceSessionStateService,
  ) {}

  @Post('check')
  @HttpCode(200)
  check(@Req() request: Request, @Body() body: unknown) {
    return this.internalAuth.execute(
      request,
      () => {
        const proof = body as { accessToken?: unknown } | undefined;
        if (
          !proof ||
          typeof proof !== 'object' ||
          Array.isArray(proof) ||
          Object.keys(proof).length !== 1 ||
          !Object.hasOwn(proof, 'accessToken') ||
          typeof proof.accessToken !== 'string' ||
          !proof.accessToken
        ) {
          throw new UnauthorizedException({
            code: 'SESSION_INVALID',
            message: 'The session is invalid.',
          });
        }

        return this.sessions.checkVerifiedClaims(
          this.accessKeys.verifyMarketplaceToken(proof.accessToken),
        );
      },
      'marketplace',
    );
  }
}
