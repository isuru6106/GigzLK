import { randomUUID } from 'node:crypto';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';
import { InvalidVerificationRequestError } from './verification-request';
import { InvalidPasswordResetRequestError } from './password-reset-request';
import {
  VerificationDeliveryWindowError,
  VerificationRequestConflictError,
} from './verification-notification.repository';

@Catch()
export class NotificationExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    let status = 503;
    let code = 'NOTIFICATION_UNAVAILABLE';
    let message = 'Notification service is unavailable';

    if (exception instanceof VerificationRequestConflictError) {
      status = 409;
      code = 'IDEMPOTENCY_CONFLICT';
      message = 'Request ID is already bound to different input';
    } else if (exception instanceof VerificationDeliveryWindowError) {
      status = 422;
      code = 'DELIVERY_WINDOW_CLOSED';
      message = 'Notification delivery window has closed';
    } else if (exception instanceof InvalidPasswordResetRequestError) {
      status = 422;
      code = 'INVALID_PASSWORD_RESET_REQUEST';
      message = 'Invalid password reset notification request';
    } else if (exception instanceof InvalidVerificationRequestError) {
      status = 422;
      code = 'INVALID_VERIFICATION_REQUEST';
      message = 'Invalid verification request';
    } else if (exception instanceof HttpException) {
      const safeErrors: Record<number, { code: string; message: string }> = {
        400: {
          code: 'INVALID_REQUEST',
          message: 'Invalid request',
        },
        401: {
          code: 'SERVICE_AUTH_INVALID',
          message: 'Service authentication is invalid',
        },
        403: {
          code: 'SERVICE_ACCESS_DENIED',
          message: 'Service access is denied',
        },
        404: {
          code: 'NOTIFICATION_NOT_FOUND',
          message: 'Notification not found',
        },
        429: {
          code: 'RATE_LIMITED',
          message: 'Request limit exceeded',
        },
      };

      const httpStatus = exception.getStatus();
      const safeError = safeErrors[httpStatus];

      if (safeError) {
        status = httpStatus;
        code = safeError.code;
        message = safeError.message;
      } else if (httpStatus === 503) {
        const body = exception.getResponse();

        if (
          typeof body === 'object' &&
          body !== null &&
          'code' in body &&
          body.code === 'SERVICE_AUTH_UNAVAILABLE'
        ) {
          code = 'SERVICE_AUTH_UNAVAILABLE';
          message = 'Service authentication is unavailable';
        }
      }
    }

    response.setHeader('Cache-Control', 'no-store');
    response.status(status).json({
      code,
      message,
      requestId: randomUUID(),
    });
  }
}
