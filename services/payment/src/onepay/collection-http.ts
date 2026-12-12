import {
  Controller,
  Get,
  Post,
  Param,
  Req,
  Injectable,
  HttpException,
  HttpCode,
  Header,
} from '@nestjs/common';
import type { Request } from 'express';
import { visit } from 'jsonc-parser';
import { DatabaseService } from '../database.service';
import {
  OnePayCollectionAuthority,
  OnePayCallbackVerifier,
  CollectionConflict,
  validId,
} from './collection.ports';
import { OnePayCollectionRepository } from './collection.repository';
import { OnePaySandboxCollectionService } from './collection.service';
import {
  OnePaySandboxProvider,
  readOnePaySandboxConfig,
} from './onepay.provider';

type RawRequest = Request & { rawBody?: Buffer };
function body(request: RawRequest, fields: string[]): Record<string, unknown> {
  const raw = request.rawBody;
  if (!raw || raw.length > 4096) throw new CollectionConflict();
  const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  const keys: Set<string>[] = [];
  visit(
    text,
    {
      onObjectBegin() {
        keys.push(new Set());
      },
      onObjectProperty(key) {
        const set = keys.at(-1);
        if (!set || set.has(key)) throw new CollectionConflict();
        set.add(key);
      },
      onObjectEnd() {
        keys.pop();
      },
      onError() {
        throw new CollectionConflict();
      },
    },
    { disallowComments: true, allowTrailingComma: false },
  );
  const value: unknown = JSON.parse(text);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    !fields.every((f) => Object.hasOwn(value, f))
  )
    throw new CollectionConflict();
  return value as Record<string, unknown>;
}
@Injectable()
export class OnePayHttpFactory {
  constructor(private readonly database: DatabaseService) {}
  // This is a request-local composition gate, never credentials from the body.
  forRequest(_request: Request): OnePaySandboxCollectionService {
    void _request;
    const denied = new OnePayCollectionAuthority();
    return new OnePaySandboxCollectionService(
      new OnePayCollectionRepository(this.database, denied),
      denied,
      new OnePaySandboxProvider(readOnePaySandboxConfig()),
      new OnePayCallbackVerifier(),
    );
  }
}
@Controller('internal/v1/payments/onepay')
export class OnePayCollectionController {
  constructor(private readonly factory: OnePayHttpFactory) {}
  private async run<T>(
    request: Request,
    action: (service: OnePaySandboxCollectionService) => Promise<T>,
  ) {
    try {
      return await action(this.factory.forRequest(request));
    } catch (failure) {
      throw new HttpException(
        {
          code:
            failure instanceof CollectionConflict
              ? 'INVALID_OR_CONFLICTING_COLLECTION_REQUEST'
              : 'COLLECTION_UNAVAILABLE',
        },
        failure instanceof CollectionConflict ? 409 : 503,
      );
    }
  }
  @Post('checkouts')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  checkout(@Req() request: RawRequest) {
    return this.run(request, (service) => {
      const value = body(request, ['paymentId', 'operationId']);
      return service.checkout(
        validId(value.paymentId as string),
        validId(value.operationId as string),
      );
    });
  }
  @Get('operations/:operationId')
  @Header('Cache-Control', 'no-store')
  lookup(@Req() request: Request, @Param('operationId') id: string) {
    return this.run(request, (service) => service.lookup(validId(id)));
  }
  @Post('operations/:operationId/reconcile')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reconcile(@Req() request: RawRequest, @Param('operationId') id: string) {
    return this.run(request, (service) => {
      body(request, []);
      return service.reconcile(validId(id));
    });
  }
  @Post('callback')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  callback(@Req() request: RawRequest) {
    return this.run(request, (service) => {
      if (!request.rawBody || request.rawBody.length > 4096)
        throw new CollectionConflict();
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(request.headers))
        if (typeof value === 'string') headers[key] = value;
      return service.receiveCallback(request.rawBody, headers);
    });
  }
}
