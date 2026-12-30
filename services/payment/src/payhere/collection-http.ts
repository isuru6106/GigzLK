import {
  Controller,
  Get,
  Post,
  Param,
  Req,
  Injectable,
  Optional,
  HttpException,
  HttpCode,
  Header,
} from '@nestjs/common';
import type { Request } from 'express';
import { visit } from 'jsonc-parser';
import { DatabaseService } from '../database.service';
import {
  PayHereSandboxHostBindings,
  sandboxCollectionAuthority,
  validId,
} from './collection.ports';
import { PayHereCheckout, CollectionConflict } from './payhere.provider';
import { PayHereCollectionService } from './collection.service';
type RawRequest = Request & { rawBody?: Buffer };
function body(request: RawRequest, keys: string[]) {
  const raw = request.rawBody;
  if (!raw || raw.length > 4096) throw new CollectionConflict();
  const text = new TextDecoder('utf-8', { fatal: true }).decode(raw),
    stack: Set<string>[] = [];
  visit(
    text,
    {
      onObjectBegin() {
        stack.push(new Set());
      },
      onObjectProperty(k) {
        const s = stack.at(-1);
        if (!s || s.has(k)) throw new CollectionConflict();
        s.add(k);
      },
      onObjectEnd() {
        stack.pop();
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
    Object.keys(value).sort().join() !== [...keys].sort().join()
  )
    throw new CollectionConflict();
  return value as Record<string, unknown>;
}
@Injectable()
export class PayHereHttpFactory {
  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly sandboxHost?: PayHereSandboxHostBindings,
  ) {}
  // Explicit reviewed host ports are still required; flags/credentials grant nothing.
  forRequest(request: Request): PayHereCollectionService {
    const provider = new PayHereCheckout(process.env);
    return new PayHereCollectionService(
      this.database,
      sandboxCollectionAuthority(
        process.env,
        provider,
        this.sandboxHost,
        request,
      ),
      provider,
    );
  }
}

@Controller('internal/v1/payments/payhere')
export class PayHereCollectionController {
  constructor(private readonly factory: PayHereHttpFactory) {}
  private async run<T>(
    request: Request,
    action: (service: PayHereCollectionService) => Promise<T>,
  ) {
    try {
      return await action(this.factory.forRequest(request));
    } catch (e) {
      throw new HttpException(
        {
          code:
            e instanceof CollectionConflict
              ? 'INVALID_OR_CONFLICTING_COLLECTION_REQUEST'
              : 'COLLECTION_UNAVAILABLE',
        },
        e instanceof CollectionConflict ? 409 : 503,
      );
    }
  }
  @Post('checkouts')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  checkout(@Req() request: RawRequest) {
    return this.run(request, (s) => {
      const v = body(request, ['paymentId', 'operationId']);
      return s.checkout(
        validId(v.paymentId as string),
        validId(v.operationId as string),
      );
    });
  }
  @Get('operations/:operationId')
  @Header('Cache-Control', 'no-store')
  lookup(@Req() request: Request, @Param('operationId') id: string) {
    return this.run(request, (s) => s.lookup(validId(id)));
  }
  @Post('operations/:operationId/reconcile')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reconcile(@Req() request: RawRequest, @Param('operationId') id: string) {
    return this.run(request, (s) => {
      body(request, []);
      return s.reconcile(validId(id));
    });
  }
  @Post('notify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  notify(@Req() request: RawRequest) {
    return this.run(request, (s) => {
      if (!request.rawBody) throw new CollectionConflict();
      const types = [];
      for (let i = 0; i < request.rawHeaders.length; i += 2)
        if (request.rawHeaders[i].toLowerCase() === 'content-type')
          types.push(request.rawHeaders[i + 1]);
      if (types.length !== 1) throw new CollectionConflict();
      return s.notify(request.rawBody, types[0]);
    });
  }
}
