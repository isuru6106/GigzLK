import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Res,
  UnauthorizedException,
  UseFilters,
} from '@nestjs/common';
import type { Response } from 'express';
import { NotificationExceptionFilter } from './notification-exception.filter';
import { NotificationInternalService } from './notification-internal.service';

@Controller('internal/v1/notifications')
@UseFilters(NotificationExceptionFilter)
export class NotificationInternalController {
  constructor(private readonly notifications: NotificationInternalService) {}

  @Post('email-verification')
  @Header('Cache-Control', 'no-store')
  async submit(
    @Headers('authorization') authorization: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() input: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.requireBearer(authorization);

    const key = this.requireUuid(idempotencyKey);

    const result = await this.notifications.submit(authorization, input, key);

    response.status(result.created ? 202 : 200);

    return result.notification;
  }

  @Post('password-reset')
  @Header('Cache-Control', 'no-store')
  async submitReset(
    @Headers('authorization') authorization: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() input: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.requireBearer(authorization);
    const result = await this.notifications.submitReset(
      authorization,
      input,
      this.requireUuid(idempotencyKey),
    );
    response.status(result.created ? 202 : 200);
    return result.notification;
  }

  @Get('by-request/:requestId')
  @Header('Cache-Control', 'no-store')
  readByRequest(
    @Headers('authorization') authorization: string | undefined,
    @Param('requestId') requestId: string,
  ) {
    this.requireBearer(authorization);

    return this.notifications.readByRequest(
      authorization,
      this.requireUuid(requestId),
    );
  }

  @Get(':notificationId')
  @Header('Cache-Control', 'no-store')
  read(
    @Headers('authorization') authorization: string | undefined,
    @Param('notificationId') notificationId: string,
  ) {
    this.requireBearer(authorization);

    return this.notifications.read(
      authorization,
      this.requireUuid(notificationId),
    );
  }

  @Post(':notificationId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  cancel(
    @Headers('authorization') authorization: string | undefined,
    @Param('notificationId') notificationId: string,
    @Body() input: unknown,
  ) {
    this.requireBearer(authorization);

    if (
      input !== undefined &&
      (typeof input !== 'object' ||
        input === null ||
        Array.isArray(input) ||
        Object.keys(input).length !== 0)
    ) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'Cancellation accepts no request fields',
      });
    }

    return this.notifications.cancel(
      authorization,
      this.requireUuid(notificationId),
    );
  }

  private requireBearer(authorization: string | undefined): void {
    if (
      typeof authorization !== 'string' ||
      !/^Bearer [\x21-\x7E]{1,4096}$/i.test(authorization)
    ) {
      throw new UnauthorizedException({
        code: 'SERVICE_AUTH_INVALID',
        message: 'A service credential is required',
      });
    }
  }

  private requireUuid(value: string | undefined): string {
    if (
      typeof value !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    ) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'A valid UUID is required',
      });
    }

    return value.toLowerCase();
  }
}
