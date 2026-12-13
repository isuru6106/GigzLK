import { constants, randomBytes, sign, type KeyObject } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { visit } from 'jsonc-parser';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { reviewedGate } from './runtime-boundary';

// Wire-only client. No inbound proof registry, registration, eligibility or action
// authority is supplied. Context must come from an independently admitted host.
export type MembershipContext = Readonly<{
  accountId: string; sessionId: string; validUntilMs: number;
  assignmentId: string; contractRevision: number;
  workerAccountId: string; publisherAccountId: string;
}>;
export type MembershipSettings = Readonly<{
  authOrigin: string; contractOrigin: string; allowLoopbackHttp?: boolean;
  issuer: string; subject: string; keyId: string; privateKey: KeyObject;
  authAudience: string; contractAudience: string; overallMs: number;
}>;
export type ReadBinding = MembershipContext & Readonly<{
  issuer: string; subject: string; audience: string;
  action: 'POST /internal/v1/auth/session/check' | 'READ_ASSIGNMENT_MEMBERSHIP'; resource: string;
}>;
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
function fail(code: string, status = 503): never { throw new HttpException({ code }, status); }
function object(bytes: Buffer): Record<string, unknown> {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes), stack: Set<string>[] = [];
    visit(text, {
      onObjectBegin: () => { stack.push(new Set()); },
      onObjectProperty: key => { const keys = stack.at(-1)!; if (keys.has(key)) throw Error(); keys.add(key); },
      onObjectEnd: () => { stack.pop(); }, onError: () => { throw Error(); },
    }, { disallowComments: true, allowTrailingComma: false });
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value as Record<string, unknown>;
  } catch { throw new ServiceUnavailableException({ code: 'RESPONSE_INVALID' }); }
}
function fields(value: Record<string, unknown>, expected: string[]) {
  if (Object.keys(value).sort().join() !== [...expected].sort().join()) fail('RESPONSE_INVALID');
}
function origin(value: string, local: boolean) {
  const u = new URL(value);
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password ||
      (u.protocol !== 'https:' && !(local && u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))))
    throw Error('Trusted HTTPS origin required');
  return u.origin;
}
async function beforeAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const expired = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  // Promise.race observes both outcomes even when signing finishes after abort.
  try { return await Promise.race([work, expired]); }
  finally { signal.removeEventListener('abort', abort); }
}

export function createMembershipInputs(env: NodeJS.ProcessEnv, input: MembershipSettings,
  policy: { assertCurrent(): void; requireRead(context: ReadBinding): void }) {
  const current = reviewedGate(env, policy?.assertCurrent?.bind(policy));
  const settings = Object.freeze({ ...input });
  if (typeof policy?.requireRead !== 'function') throw Error('Independent membership read authority required');
  const allow = policy.requireRead.bind(policy);
  const auth = origin(settings.authOrigin, settings.allowLoopbackHttp === true);
  const contract = origin(settings.contractOrigin, settings.allowLoopbackHttp === true);
  for (const value of [settings.issuer, settings.subject, settings.authAudience, settings.contractAudience])
    if (!value || value.trim() !== value || value.length > 255 || /[\u0000-\u001f\u007f]/.test(value)) throw Error('Exact caller/audience required');
  if (settings.authAudience === settings.contractAudience ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(settings.keyId) ||
      settings.privateKey?.type !== 'private' || settings.privateKey.asymmetricKeyType !== 'rsa' ||
      (settings.privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
      !Number.isSafeInteger(settings.overallMs) || settings.overallMs < 1 || settings.overallMs > 5000)
    throw Error('Bounded reviewed signing configuration required');
  const check = (context: MembershipContext, isAuth: boolean) => {
    current();
    if (Date.now() >= context.validUntilMs) fail('CONTEXT_UNAVAILABLE');
    const value: unknown = allow(Object.freeze({ ...context, issuer: settings.issuer, subject: settings.subject,
      audience: isAuth ? settings.authAudience : settings.contractAudience,
      action: isAuth ? 'POST /internal/v1/auth/session/check' : 'READ_ASSIGNMENT_MEMBERSHIP',
      resource: isAuth ? context.sessionId : context.assignmentId }));
    if (value !== undefined) {
      if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {});
      fail('CONTEXT_UNAVAILABLE');
    }
    if (Date.now() >= context.validUntilMs) fail('CONTEXT_UNAVAILABLE');
  };
  const issue = async (audience: string) => {
    const now = Math.floor(Date.now() / 1000), encode = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const header = encode({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: settings.keyId });
    const claims = encode({ iss: settings.issuer, sub: settings.subject, aud: audience,
      jti: randomBytes(16).toString('hex'), iat: now, exp: now + 30 });
    if (Buffer.from(header, 'base64url').length > 512 || Buffer.from(claims, 'base64url').length > 2048) fail('SIGNING_UNAVAILABLE');
    const data = header + '.' + claims;
    const signature = await new Promise<Buffer>((resolve, reject) => sign('sha256', Buffer.from(data, 'ascii'),
      { key: settings.privateKey, padding: constants.RSA_PKCS1_PADDING }, (error, bytes) => error ? reject(error) : resolve(bytes)));
    const token = data + '.' + signature.toString('base64url');
    if (token.length > 4096) fail('SIGNING_UNAVAILABLE');
    return token;
  };
  return Object.freeze({
    // No read/mutation permission is returned: these are policy inputs only.
    async read(inputContext: MembershipContext, accessToken: string) {
      const context = Object.freeze({ ...inputContext });
      if (![context.accountId, context.sessionId, context.assignmentId, context.workerAccountId, context.publisherAccountId].every(uuid) ||
          context.workerAccountId === context.publisherAccountId || !Number.isSafeInteger(context.validUntilMs) ||
          !Number.isInteger(context.contractRevision) || context.contractRevision < 1 || context.contractRevision > 2147483647 ||
          typeof accessToken !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(accessToken)) fail('CONTEXT_UNAVAILABLE');
      const parties = new Set([context.workerAccountId, context.publisherAccountId]);
      if (!parties.has(context.accountId)) fail('MEMBERSHIP_DENIED', 403);
      const until = performance.now() + settings.overallMs;
      const request = async (isAuth: boolean) => {
        const unavailable = isAuth ? 'AUTH_UNAVAILABLE' : 'CONTRACT_UNAVAILABLE';
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const phaseUntil = Math.min(until, performance.now() + (isAuth ? 3000 : 5000));
          check(context, isAuth);
          const remaining = Math.floor(phaseUntil - performance.now());
          if (remaining < 1) fail(unavailable);
          const controller = new AbortController(), signal = controller.signal;
          timer = setTimeout(() => controller.abort(new Error('Lookup deadline exceeded')), remaining);
          const assertion = await beforeAbort(issue(isAuth ? settings.authAudience : settings.contractAudience), signal);
          signal.throwIfAborted(); check(context, isAuth); // same principal/grant, immediately before dispatch
          if (performance.now() >= phaseUntil) fail(unavailable);
          const response = await fetch(isAuth ? auth + '/internal/v1/auth/session/check' :
            contract + '/internal/contracts/assignments/' + context.assignmentId + '/membership', {
            method: isAuth ? 'POST' : 'GET', redirect: 'error', signal,
            headers: { Authorization: 'Bearer ' + assertion, 'Accept-Encoding': 'identity', 'Cache-Control': 'no-store',
              ...(isAuth ? { 'Content-Type': 'application/json' } : { 'X-Contract-Revision': String(context.contractRevision) }) },
            ...(isAuth ? { body: JSON.stringify({ accessToken }) } : {}),
          });
          if (!/^application\/json(?:\s*;.*)?$/i.test(response.headers.get('content-type') ?? '') ||
              (response.headers.get('content-encoding') ?? 'identity') !== 'identity' ||
              !(response.headers.get('cache-control') ?? '').split(',').some(v => v.trim().toLowerCase() === 'no-store')) fail(unavailable);
          const reader = response.body?.getReader(); if (!reader) fail(unavailable);
          const chunks: Buffer[] = []; let bytes = 0;
          try { for (;;) { const part = await reader.read(); if (part.done) break;
            bytes += part.value.length; if (bytes > 8192) { void reader.cancel().catch(() => {}); fail(unavailable); }
            chunks.push(Buffer.from(part.value)); } } finally { reader.releaseLock(); }
          signal.throwIfAborted(); check(context, isAuth);
          if (performance.now() >= phaseUntil) fail(unavailable);
          const body = object(Buffer.concat(chunks));
          if (isAuth && response.status === 401 && body.code === 'SESSION_INVALID') fail('SESSION_INVALID', 401);
          if (!isAuth && [403, 404].includes(response.status)) fail('MEMBERSHIP_DENIED', 403);
          if (response.status !== 200) fail(unavailable);
          return body;
        } catch (error) {
          if (error instanceof HttpException && [401, 403].includes(error.getStatus())) throw error;
          fail(unavailable);
        } finally { clearTimeout(timer); }
      };
      const session = async () => {
        const body = await request(true);
        fields(body, ['status', 'accountId', 'sessionId', 'sessionExpiresAt', 'audience', 'authenticationMethods']);
        if (body.status !== 'ACTIVE' || body.accountId !== context.accountId || body.sessionId !== context.sessionId ||
            body.audience !== 'marketplace' || JSON.stringify(body.authenticationMethods) !== '["PASSWORD"]' ||
            typeof body.sessionExpiresAt !== 'string' || !Number.isFinite(Date.parse(body.sessionExpiresAt)) ||
            Date.parse(body.sessionExpiresAt) < context.validUntilMs) fail('AUTH_UNAVAILABLE');
      };
      await session();
      const body = await request(false);
      fields(body, ['assignmentId', 'contractRevision', 'fields']);
      if (body.assignmentId !== context.assignmentId || body.contractRevision !== context.contractRevision ||
          !body.fields || typeof body.fields !== 'object' || Array.isArray(body.fields)) fail('CONTRACT_UNAVAILABLE');
      const membership = body.fields as Record<string, unknown>;
      fields(membership, ['participantAccountIds']);
      const ids = membership.participantAccountIds;
      if (!Array.isArray(ids) || ids.length > 2 || !ids.every(uuid) || new Set(ids).size !== ids.length ||
          !ids.every(id => parties.has(id)) || !ids.includes(context.accountId)) fail('MEMBERSHIP_DENIED', 403);
      await session(); check(context, false);
      if (performance.now() >= until) fail('CONTRACT_UNAVAILABLE');
      return Object.freeze({ assignmentId: context.assignmentId, contractRevision: context.contractRevision,
        participantAccountIds: Object.freeze([...ids]), checkedAccountId: context.accountId });
    },
  });
}
