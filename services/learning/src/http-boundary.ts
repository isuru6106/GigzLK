import { observeAuthUnavailable } from './observability';
import {
  BadRequestException,
  CanActivate,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  Injectable,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
export const revision = z.number().int().min(1).max(2147483646);
export const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes("\0"));
export function parse<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException("Invalid request");
  return result.data;
}
// Only a reviewed service/delegation adapter may produce proof. Headers/body
// never establish actor, roles, caller namespace or a reusable local proof.
@Injectable()
export class HttpAuthority {
  async authenticate(_request: unknown): Promise<unknown> {
    throw new ServiceUnavailableException("Domain authority unavailable");
  }
}
const verifiedProof = Symbol("verified-domain-proof");
export function proof(request: Record<symbol, unknown>): unknown {
  if (!request[verifiedProof])
    throw new ServiceUnavailableException("Domain authority unavailable");
  return request[verifiedProof];
}
@Injectable()
export class DomainGuard implements CanActivate {
  constructor(
    @Inject(HttpAuthority) private readonly authority: HttpAuthority,
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const value = await this.authority.authenticate(request);
    if (!value)
      throw new ServiceUnavailableException("Domain authority unavailable");
    request[verifiedProof] = value;
    return true;
  }
}
@Catch()
export class DomainErrors implements ExceptionFilter {
  catch(error: unknown, host: import("@nestjs/common").ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    const status = error instanceof HttpException ? error.getStatus() : 503;
    const detail = error instanceof HttpException ? error.getResponse() : undefined;
    const authCode = detail && typeof detail === 'object' && 'code' in detail ? detail.code : undefined;
    observeAuthUnavailable(response, authCode);
    response.setHeader("Cache-Control", "no-store");
    response
      .status(status)
      .json({
        code:
          status === 401 && (authCode === 'SESSION_INVALID' || authCode === 'SERVICE_AUTH_INVALID')
            ? authCode
            : status === 400
            ? "INVALID_REQUEST"
            : status === 403
              ? "FORBIDDEN"
              : status === 404
                ? "NOT_FOUND"
                : status === 409
                  ? "CONFLICT"
                  : "DOMAIN_UNAVAILABLE",
      });
  }
}
