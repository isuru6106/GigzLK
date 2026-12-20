import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  VerificationNotificationClient,
  VerificationNotificationPending,
  type VerificationNotificationMetadata,
} from './verification-notification.client';

describe('v1 verification Notification HTTP client', () => {
  let server: Server,
    origin: string,
    requests: {
      path: string;
      method: string;
      headers: Record<string, unknown>;
      body: string;
    }[];
  const requestId = randomUUID(),
    notificationId = randomUUID();
  const metadata: VerificationNotificationMetadata = {
    requestId,
    notificationId,
    status: 'QUEUED',
    deliveryOutcome: 'NOT_SENT',
    expiresAt: '2030-01-01T00:30:00.000Z',
    attempts: 0,
    cancellationRequested: false,
  };
  let mode = 'ok',
    assertions = 0,
    allowed = true;
  const input = {
    requestId,
    recipientEmail: 'synthetic@example.test',
    verificationUrl:
      'https://synthetic.example.test/verification#synthetic-token',
    expiresAt: metadata.expiresAt,
    templateId: 'email-verification-v1' as const,
  };
  beforeEach(async () => {
    mode = 'ok';
    assertions = 0;
    allowed = true;
    requests = [];
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (b: Buffer) => chunks.push(b));
      req.on('end', () => {
        requests.push({
          path: req.url!,
          method: req.method!,
          headers: req.headers,
          body: Buffer.concat(chunks).toString(),
        });
        res.setHeader('Content-Type', 'application/json');
        res.statusCode =
          mode === 'missing'
            ? 404
            : req.url === '/internal/v1/notifications/email-verification'
              ? 202
              : 200;
        res.end(
          mode === 'duplicate'
            ? JSON.stringify(metadata).replace(
                '"attempts":0',
                '"attempts":0,"attempts":1',
              )
            : JSON.stringify({
                ...metadata,
                ...(mode === 'wrong' ? { requestId: randomUUID() } : {}),
                ...(mode === 'extra'
                  ? { verificationUrl: 'private-fixture' }
                  : {}),
              }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    origin = 'http://127.0.0.1:' + address.port;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });
  const client = () =>
    new VerificationNotificationClient(
      origin,
      {
        assertCurrent(binding) {
          expect(Object.isFrozen(binding)).toBe(true);
          if (!allowed) throw Error('revoked');
        },
        assertion() {
          return Promise.resolve('fixture.' + ++assertions + '.proof');
        },
      },
      'https://synthetic.example.test',
      '/verification',
      true,
    );
  it('sends exact v1 submission and original caller-scoped lookup/cancel with fresh proof', async () => {
    const c = client();
    await expect(c.submit(input)).resolves.toEqual(metadata);
    await c.lookup(requestId);
    await c.cancel(requestId, notificationId);
    expect(requests.map((r) => r.path)).toEqual([
      '/internal/v1/notifications/email-verification',
      '/internal/v1/notifications/by-request/' + requestId,
      '/internal/v1/notifications/' + notificationId + '/cancel',
    ]);
    expect(JSON.parse(requests[0].body)).toEqual(input);
    expect(requests[0].headers['idempotency-key']).toBe(requestId);
    expect(requests[2].body).toBe('{}');
    expect(new Set(requests.map((r) => r.headers.authorization)).size).toBe(3);
  });
  it('missing, mismatched, duplicate and private-field responses stay unresolved without replacement calls', async () => {
    for (const m of ['missing', 'wrong', 'duplicate', 'extra']) {
      mode = m;
      await expect(client().lookup(requestId)).rejects.toBeInstanceOf(
        VerificationNotificationPending,
      );
    }
    expect(requests).toHaveLength(4);
    expect(requests.every((r) => r.method === 'GET')).toBe(true);
  });
  it('revocation during deferred signing blocks HTTP without replacing identity', async () => {
    let start!: () => void, release!: (s: string) => void;
    const started = new Promise<void>((r) => {
        start = r;
      }),
      signed = new Promise<string>((r) => {
        release = r;
      });
    const c = new VerificationNotificationClient(
      origin,
      {
        assertCurrent() {
          if (!allowed) throw Error('revoked');
        },
        assertion() {
          start();
          return signed;
        },
      },
      'https://synthetic.example.test',
      '/verification',
      true,
    );
    const work = c.submit(input);
    await started;
    allowed = false;
    release('fixture.signed.proof');
    await expect(work).rejects.toBeInstanceOf(VerificationNotificationPending);
    expect(requests).toHaveLength(0);
  });
  it('unapproved URL/query/extra field payloads deny before network', async () => {
    const c = client();
    for (const p of [
      {
        ...input,
        verificationUrl: input.verificationUrl.replace(
          '/verification#',
          '/other#',
        ),
      },
      {
        ...input,
        verificationUrl:
          'https://synthetic.example.test/verification?token=forbidden',
      },
      { ...input, accountId: randomUUID() },
    ])
      await expect(c.submit(p)).rejects.toBeInstanceOf(
        VerificationNotificationPending,
      );
    expect(requests).toHaveLength(0);
  });
});
