import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import {
  SmtpVerificationDelivery,
  escapeHtml,
  smtpDelivery,
  type SmtpSender,
} from './smtp-delivery';

describe('explicit SMTP delivery', () => {
  const input = {
    notificationId: 'test-1',
    recipientEmail: 'worker@example.test',
    verificationUrl: 'https://example.test/verify?value=%22&other=1',
    expiresAt: new Date(Date.now() + 60000),
  };
  it('does not connect or claim success when disabled and rejects malformed enablement', async () => {
    expect(await smtpDelivery({}).send(input)).toEqual({
      outcome: 'NOT_SENT',
      retryable: false,
    });
    expect(() => smtpDelivery({ EMAIL_DELIVERY_ENABLED: 'TRUE' })).toThrow();
    expect(() => smtpDelivery({ EMAIL_DELIVERY_ENABLED: 'true' })).toThrow();
    expect(() =>
      smtpDelivery({
        EMAIL_DELIVERY_ENABLED: 'true',
        NODE_ENV: 'production',
        SMTP_ADAPTER: 'LOCAL_SANDBOX',
      }),
    ).toThrow();
  });
  it('requires explicit TLS and complete enabled configuration without a fallback', () => {
    const env = {
      EMAIL_DELIVERY_ENABLED: 'true',
      SMTP_ADAPTER: 'SMTP',
      NODE_ENV: 'test',
      CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: '587',
      SMTP_USER: 'fixture',
      SMTP_PASS: 'fixture-only',
      SMTP_FROM: 'sender@example.test',
    };
    expect(() => smtpDelivery(env)).toThrow();
    expect(() => smtpDelivery({ ...env, SMTP_TLS_MODE: 'NONE' })).toThrow();
    expect(() =>
      smtpDelivery({ ...env, SMTP_TLS_MODE: 'STARTTLS', SMTP_PASS: '' }),
    ).toThrow();
    expect(() =>
      smtpDelivery({ ...env, SMTP_TLS_MODE: 'STARTTLS', SMTP_PORT: '0' }),
    ).toThrow();
    expect(() =>
      smtpDelivery({
        ...env,
        SMTP_TLS_MODE: 'STARTTLS',
        NODE_ENV: 'production',
      }),
    ).toThrow();
  });
  it('escapes content, produces both bodies, and does not fetch attachments', async () => {
    const sendMail = jest.fn().mockResolvedValue({
      accepted: [input.recipientEmail],
      rejected: [],
      messageId: 'smtp-fixture',
    });
    const delivery = new SmtpVerificationDelivery(
      { sendMail },
      'sender@example.test',
    );
    expect((await delivery.send(input)).outcome).toBe('ACCEPTED');
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.any(String) as unknown,
        html: expect.stringContaining('&amp;') as unknown,
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    );
    expect(escapeHtml('<script>"\'&')).toBe('&lt;script&gt;&quot;&#39;&amp;');
  });
  it('rejects header injection/expired payloads and retains uncertain outcomes', async () => {
    const sendMail = jest
      .fn()
      .mockRejectedValue(new Error('opaque fixture failure'));
    const delivery = new SmtpVerificationDelivery(
      { sendMail },
      'sender@example.test',
    );
    expect(
      await delivery.send({
        ...input,
        recipientEmail: 'a@example.test\r\nBcc:b@example.test',
      }),
    ).toEqual({ outcome: 'NOT_SENT', retryable: false });
    expect(sendMail).not.toHaveBeenCalled();
    expect(await delivery.send(input)).toEqual({
      outcome: 'MAY_HAVE_BEEN_SENT',
    });
  });
  it('renders reset text and escaped HTML without attachments and preserves SMTP uncertainty', async () => {
    const sendMail = jest
      .fn<
        ReturnType<SmtpSender['sendMail']>,
        Parameters<SmtpSender['sendMail']>
      >()
      .mockResolvedValue({
        accepted: [input.recipientEmail],
        rejected: [],
        messageId: 'smtp-reset-fixture',
      });
    const delivery = new SmtpVerificationDelivery(
      { sendMail },
      'sender@example.test',
    );
    const reset = {
      notificationId: input.notificationId,
      recipientEmail: input.recipientEmail,
      expiresAt: input.expiresAt,
      templateId: 'password-reset-v1' as const,
      resetUrl: 'https://example.test/reset#fixture&quoted="value"',
    };
    expect((await delivery.send(reset)).outcome).toBe('ACCEPTED');
    const message = sendMail.mock.calls[0][0];
    expect(message.subject).toBe('Reset your GigZLK password');
    expect(message.text).toContain('Reset your password');
    expect(message.html).toContain('&amp;');
    expect(message).not.toHaveProperty('attachments');
    sendMail.mockRejectedValue(new Error('Synthetic timeout'));
    expect(await delivery.send(reset)).toEqual({
      outcome: 'MAY_HAVE_BEEN_SENT',
    });
    expect(
      await delivery.send({
        ...reset,
        resetUrl: 'http://example.test/reset#fixture',
      }),
    ).toEqual({ outcome: 'NOT_SENT', retryable: false });
  });
  it('rejects foreign/ambiguous recipient acknowledgements and stores no provider-echoed PII', async () => {
    const sendMail = jest.fn().mockResolvedValue({
      accepted: ['foreign@example.test'],
      rejected: [],
      messageId: 'fixture',
    });
    const delivery = new SmtpVerificationDelivery(
      { sendMail },
      'sender@example.test',
    );
    expect(await delivery.send(input)).toEqual({
      outcome: 'MAY_HAVE_BEEN_SENT',
    });
    sendMail.mockResolvedValue({
      accepted: [input.recipientEmail],
      rejected: [],
      messageId: '',
    });
    expect(await delivery.send(input)).toEqual({
      outcome: 'MAY_HAVE_BEEN_SENT',
    });
    sendMail.mockResolvedValue({
      accepted: [input.recipientEmail],
      messageId: 'fixture',
    });
    expect(await delivery.send(input)).toEqual({
      outcome: 'MAY_HAVE_BEEN_SENT',
    });
    sendMail.mockResolvedValue({
      accepted: [input.recipientEmail],
      rejected: [],
      messageId: input.recipientEmail,
    });
    const result = await delivery.send(input);
    expect(result).toEqual({
      outcome: 'ACCEPTED',
      providerReference: expect.stringMatching(
        /^<verification-[0-9a-f]{64}@notification\.invalid>$/,
      ) as unknown,
    });
    expect(JSON.stringify(result)).not.toContain(input.recipientEmail);
    expect(JSON.stringify(result)).not.toContain(input.verificationUrl);
  });

  it('delivers only to an explicitly selected loopback SMTP fixture', async () => {
    let wire = '';
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.write('220 fixture ESMTP\r\n');
      let buffer = '',
        data = false;
      socket.on('data', (chunk) => {
        buffer += chunk.toString();
        let i: number;
        while ((i = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          if (data) {
            if (line === '.') {
              data = false;
              socket.write('250 queued-fixture\r\n');
            } else wire += line + '\n';
            continue;
          }
          if (line.startsWith('EHLO'))
            socket.write('250-fixture\r\n250 AUTH PLAIN\r\n');
          else if (line.startsWith('AUTH'))
            socket.write('235 authenticated\r\n');
          else if (line === 'DATA') {
            data = true;
            socket.write('354 send data\r\n');
          } else if (line === 'QUIT') {
            socket.end('221 bye\r\n');
          } else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw Error('Fixture not listening');
      const adapter = smtpDelivery({
        EMAIL_DELIVERY_ENABLED: 'true',
        SMTP_ADAPTER: 'LOCAL_SANDBOX',
        NODE_ENV: 'test',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(address.port),
        SMTP_USER: 'fixture',
        SMTP_PASS: 'fixture-only',
        SMTP_FROM: 'sender@example.test',
      });
      expect((await adapter.send(input)).outcome).toBe('ACCEPTED');
      expect(
        (
          await adapter.send({
            notificationId: 'reset-test',
            recipientEmail: input.recipientEmail,
            expiresAt: input.expiresAt,
            templateId: 'password-reset-v1',
            resetUrl: 'https://example.test/reset#fixture',
          })
        ).outcome,
      ).toBe('ACCEPTED');
      expect(wire).toContain('Subject: Reset your GigZLK password');
      expect(wire).toContain('multipart/alternative');
      expect(wire).toContain('text/plain');
      expect(wire).toContain('text/html');
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
