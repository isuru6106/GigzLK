import { INestApplication } from '@nestjs/common';
import { NextFunction, Request, Response, raw } from 'express';
import { RECOVERY_CANCEL_PATH } from './recovery-runtime/recovery-wire';
import { resolveInternalAuthOperation } from './service-auth/assertion-operation';

export function configureHttp(app: INestApplication): void {
  app.use(
    RECOVERY_CANCEL_PATH,
    raw({ type: () => true, limit: 4096, inflate: false }),
    (
      error: unknown,
      _request: Request,
      response: Response,
      next: NextFunction,
    ) => {
      if (!error) {
        next();
        return;
      }
      response.setHeader('Cache-Control', 'no-store');
      response
        .status(400)
        .json({ code: 'INVALID_RECOVERY_REQUEST', outcome: 'UNCONFIRMED' });
    },
  );
  app.use((request: Request, response: Response, next: NextFunction) => {
    const originalTarget = request.originalUrl;
    const path = originalTarget.split('?')[0];

    let decodedPath: string;

    try {
      decodedPath = decodeURIComponent(path);
    } catch {
      response.setHeader('Cache-Control', 'no-store');
      response.status(404).json({
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
      });
      return;
    }

    if (!decodedPath.toLowerCase().startsWith('/.well-known')) {
      next();
      return;
    }

    response.setHeader('Cache-Control', 'no-store');

    if (
      request.method !== 'GET' ||
      originalTarget !== '/.well-known/jwks.json'
    ) {
      response.status(404).json({
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
      });
      return;
    }

    next();
  });

  app.use(
    '/api/v1/auth',
    (_request: Request, response: Response, next: NextFunction) => {
      response.setHeader('Cache-Control', 'no-store');
      next();
    },
  );

  app.use((request: Request, response: Response, next: NextFunction) => {
    const originalTarget = request.originalUrl;

    if (!originalTarget.toLowerCase().startsWith('/internal')) {
      next();
      return;
    }

    response.setHeader('Cache-Control', 'no-store');

    const operation = resolveInternalAuthOperation(
      request.method,
      originalTarget,
    );

    if (operation === undefined) {
      response.status(404).json({
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
      });
      return;
    }

    next();
  });
}
