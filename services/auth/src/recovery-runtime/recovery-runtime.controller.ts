import { All, Controller, Get, HttpException, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RecoveryRuntimeService } from './recovery-runtime.service';
import { parseBoundedJson } from './recovery-wire';

@Controller()
export class RecoveryRuntimeController {
  constructor(private readonly runtime: RecoveryRuntimeService) {}
  @Get('/health/recovery')
  async ready(@Res() response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    try {
      return response.status(200).json(await this.runtime.readiness());
    } catch {
      return response
        .status(503)
        .json({ status: 'UNAVAILABLE', integration: 'ADMISSION_CANCELLATION' });
    }
  }
  @All('/internal/v1/auth/login/admissions/cancel')
  async cancel(
    @Req() request: Request & { rawBody?: Buffer },
    @Res() response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    try {
      if (
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
          request.headers['content-type'] ?? '',
        )
      )
        throw new HttpException({ code: 'INVALID_RECOVERY_REQUEST' }, 400);
      const body = Buffer.isBuffer(request.body)
        ? request.body
        : (request.rawBody ?? Buffer.alloc(0));
      parseBoundedJson(body, 4096);
      return response
        .status(200)
        .json(
          await this.runtime.execute(
            request.method,
            request.originalUrl,
            request.rawHeaders,
            body,
          ),
        );
    } catch (error) {
      const status =
        error instanceof HttpException &&
        [400, 401, 403, 404].includes(error.getStatus())
          ? error.getStatus()
          : 503;
      const code = (
        {
          400: 'INVALID_RECOVERY_REQUEST',
          401: 'SERVICE_AUTH_INVALID',
          403: 'RECOVERY_ACCESS_DENIED',
          404: 'NOT_FOUND',
          503: 'AUTH_UNAVAILABLE',
        } as Record<number, string>
      )[status];
      return response.status(status).json({ code, outcome: 'UNCONFIRMED' });
    }
  }
}
