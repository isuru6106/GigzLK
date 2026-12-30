import {
  createServer,
  request as upstreamRequest,
  type ClientRequest,
} from 'node:http';
import { assertSandboxAuthorityProfile } from './collection.ports';

const notifyPath = '/internal/v1/payments/payhere/notify';

/** No automatic startup, retries, redirects, request logs or configurable upstream. */
export function createSandboxNotifyProxy(
  env: NodeJS.ProcessEnv,
  forward: typeof upstreamRequest = upstreamRequest,
) {
  assertSandboxAuthorityProfile(env);
  const server = createServer((incoming, response) => {
    const deny = (status: number) => {
      if (response.writableEnded || response.destroyed) return;
      if (!response.headersSent) {
        response.writeHead(status, {
          'Cache-Control': 'no-store',
          Connection: 'close',
        });
        response.end();
      } else response.destroy();
    };
    try {
      assertSandboxAuthorityProfile(env);
    } catch {
      deny(503);
      return;
    }
    if (incoming.method !== 'POST' || incoming.url !== notifyPath) {
      deny(404);
      return;
    }
    const types: string[] = [];
    for (let i = 0; i < incoming.rawHeaders.length; i += 2)
      if (incoming.rawHeaders[i].toLowerCase() === 'content-type')
        types.push(incoming.rawHeaders[i + 1]);
    if (
      types.length !== 1 ||
      !/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(
        types[0],
      )
    ) {
      deny(415);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => {
      deny(408);
      incoming.destroy();
    }, 10000);
    incoming.on('error', () => {
      clearTimeout(timer);
      deny(400);
    });
    incoming.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 4096) {
        clearTimeout(timer);
        deny(413);
        incoming.destroy();
      } else chunks.push(chunk);
    });
    incoming.on('end', () => {
      clearTimeout(timer);
      if (size > 4096 || response.writableEnded) return;
      try {
        assertSandboxAuthorityProfile(env);
      } catch {
        deny(503);
        return;
      }
      // Construct a fresh header allowlist; cookies/auth/forwarding headers never pass.
      let upstream: ClientRequest;
      try {
        upstream = forward(
          {
            hostname: '127.0.0.1',
            port: 3010,
            method: 'POST',
            path: notifyPath,
            headers: {
              'Content-Type': types[0],
              'Content-Length': size,
              Connection: 'close',
            },
            agent: false,
          },
          (result) => {
            // Never follow redirects or forward arbitrary provider/error bodies/headers.
            const parts: Buffer[] = [];
            let length = 0;
            result.on('data', (chunk: Buffer) => {
              length += chunk.length;
              if (length > 4096) {
                result.destroy();
                deny(502);
              } else parts.push(chunk);
            });
            result.on('error', () => {
              deny(502);
            });
            result.on('end', () => {
              clearTimeout(deadline);
              try {
                assertSandboxAuthorityProfile(env);
              } catch {
                deny(503);
                return;
              }
              const status = result.statusCode;
              if (
                status === 200 &&
                Buffer.concat(parts).toString('utf8') === 'OK'
              ) {
                response.writeHead(200, {
                  'Cache-Control': 'no-store',
                  'Content-Type': 'text/plain',
                });
                response.end('OK');
              } else deny(status === 409 ? 409 : 503);
            });
          },
        );
      } catch {
        deny(503);
        return;
      }
      const deadline = setTimeout(() => {
        upstream.destroy();
        deny(503);
      }, 60000);
      upstream.on('error', () => {
        clearTimeout(deadline);
        deny(503);
      });
      response.on('close', () => {
        clearTimeout(deadline);
        upstream.destroy();
      });
      upstream.end(Buffer.concat(chunks));
    });
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 10000;
  server.maxHeadersCount = 30;
  return server;
}

if (require.main === module) {
  try {
    createSandboxNotifyProxy(process.env)
      .on('error', () => {
        process.exitCode = 1;
      })
      .listen(18090, '127.0.0.1');
  } catch {
    process.exitCode = 1;
  }
}
