import { constants, createPublicKey, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { AssignmentTransport } from './assignments';
import { assignmentWorkSchema, exactAssignmentJson, parseAssignmentOutcome, type AssignmentWork, type AssignmentOutcome } from './assignment-contract';
import { localCheck } from './runtime-boundary';

export const CREW_SIGNING_IDENTITY = 'urn:gigzlk:local:service:crew-dispatch';
export const CREW_RECEIVER_AUDIENCE = 'urn:gigzlk:local:contract';
export type AssignmentReceiverAction = 'RESOLVE_CREW_OWNER_ASSOCIATION' | 'LOOKUP_CREW_OWNER_ASSOCIATION';
const actions: readonly AssignmentReceiverAction[] = ['RESOLVE_CREW_OWNER_ASSOCIATION', 'LOOKUP_CREW_OWNER_ASSOCIATION'];
export type AssignmentTransportSettings = Readonly<{
  contractOrigin: string; issuer: string; subject: string; contractAudience: string;
  keyId: string; privateKey: KeyObject; callerScope: string; registrationVersion: number;
  actions: readonly AssignmentReceiverAction[]; overallMs: number;
  // Plaintext is allowed ONLY for explicit loopback NODE_ENV=test fixtures.
  allowLoopbackHttp?: boolean;
}>;
export type AssignmentTransportPorts = Readonly<{
  // Must authenticate current receiver registration/key/grants, restricted query
  // provisioning, independent restore control and reviewed nested remote budgets.
  assertProvisionedCurrent(): void;
  requireCurrent(work: AssignmentWork, action: AssignmentReceiverAction): void;
  // Independently enforced aggregate/per-namespace/original-operation reservation.
  // A local counter is additional protection, never the aggregate authority.
  reserve(work: AssignmentWork, action: AssignmentReceiverAction, signal: AbortSignal): Promise<{
    assertCurrent(): void; settle(): Promise<void>;
  }>;
  // Optional host signer port. Must sign these exact bytes as RS256; async
  // waits remain supervised and retain capacity until they actually settle.
  sign?(bytes: Buffer): Promise<Buffer>;
}>;
export type CrewAssignmentTransportBinding = Readonly<{settings: AssignmentTransportSettings; ports: AssignmentTransportPorts}>;
const unavailable = () => new ServiceUnavailableException({code: 'ASSIGNMENT_UNAVAILABLE'});
const ref = (v: unknown): v is string => typeof v === 'string' && /^[\x21-\x7e]{1,255}$/.test(v);
function revision(prefix: string, value: string): void {
  if (!new RegExp('^' + prefix + '\\.[A-Za-z0-9_-]{43}$').test(value)) throw unavailable();
  const suffix = value.slice(5), decoded = Buffer.from(suffix, 'base64url');
  if (decoded.length !== 32 || decoded.toString('base64url') !== suffix) throw unavailable();
}
function enabled(env: NodeJS.ProcessEnv): void {
  if (env.CREW_ASSIGNMENT_TRANSPORT_ENABLED !== 'true' || env.CREW_ASSIGNMENT_TRANSPORT_PROFILE !== 'LOCAL_REVIEWED_V1' ||
      env.CREW_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION' || !['development', 'test'].includes(env.NODE_ENV ?? '') || process.env.NODE_ENV === 'production') throw unavailable();
}
function nativeSign(bytes: Buffer, key: KeyObject): Promise<Buffer> {
  return new Promise((resolve, reject) => sign('sha256', bytes, {key, padding: constants.RSA_PKCS1_PADDING}, (error, result) => error ? reject(error) : resolve(result)));
}
type Reply = Readonly<{status: number; body: Buffer}>;
// No fetch redirects/decompression, shared agent or caller-provided headers.
// Resolve/reject only when the request closes: cancellation does not free a slot
// while a socket/response is still unsettled.
function exchange(url: URL, method: 'POST' | 'GET', proof: string, body: Buffer | undefined, signal: AbortSignal): Promise<Reply> {
  return new Promise((resolve, reject) => {
    let result: Reply | undefined, error: unknown;
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method, agent: false, maxHeaderSize: 16384, rejectUnauthorized: true,
      headers: {authorization: 'Bearer ' + proof, accept: 'application/json', connection: 'close',
        ...(body ? {'content-type': 'application/json', 'content-length': String(body.length), 'idempotency-key': url.pathname.split('/').at(-2)!} : {})},
    }, response => {
      const counts = new Map<string, number>();
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        const name = response.rawHeaders[i].toLowerCase(); counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      const length = response.headers['content-length'];
      if (response.rawHeaders.length > 100 || [...counts.values()].some(n => n > 1) ||
          response.headers['content-type'] !== 'application/json' || response.headers['cache-control'] !== 'no-store' ||
          response.headers['content-encoding'] !== undefined || (length !== undefined && (!/^\d+$/.test(length) || Number(length) > 8192))) {
        error = unavailable(); response.destroy(); request.destroy(); return;
      }
      let size = 0; const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {size += chunk.length; if (size > 8192) {error = unavailable(); response.destroy(); request.destroy();} else chunks.push(Buffer.from(chunk));});
      response.once('error', () => {error = unavailable(); request.destroy();});
      response.once('end', () => {if (!error) result = {status: response.statusCode ?? 503, body: Buffer.concat(chunks)};});
      response.once('close', () => {if (!response.complete) {error = unavailable(); request.destroy();}});
    });
    const stop = () => {error = unavailable(); request.destroy();};
    request.once('error', () => {error = unavailable();});
    request.once('close', () => {signal.removeEventListener('abort', stop); if (error || !result) reject(unavailable()); else resolve(result);});
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, {once: true});
    if (!signal.aborted) request.end(body);
  });
}

export function createCrewAssignmentTransport(env: NodeJS.ProcessEnv, input?: AssignmentTransportSettings, ports?: AssignmentTransportPorts): AssignmentTransport {
  if (env.CREW_ASSIGNMENT_TRANSPORT_ENABLED !== 'true') return new AssignmentTransport();
  try {
    enabled(env);
    if (!input || !ports || ['assertProvisionedCurrent', 'requireCurrent', 'reserve'].some(k => typeof ports[k as keyof AssignmentTransportPorts] !== 'function')) throw unavailable();
    const s = Object.freeze({...input, actions: Object.freeze([...input.actions])}), p = {
      assert: ports.assertProvisionedCurrent.bind(ports), require: ports.requireCurrent.bind(ports), reserve: ports.reserve.bind(ports),
      sign: ports.sign ? ports.sign.bind(ports) : (bytes: Buffer) => nativeSign(bytes, s.privateKey),
    };
    const origin = new URL(s.contractOrigin);
    if (origin.origin !== s.contractOrigin || origin.username || origin.password ||
        (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && s.allowLoopbackHttp === true && env.NODE_ENV === 'test' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname))) ||
        s.issuer !== CREW_SIGNING_IDENTITY || s.subject !== CREW_SIGNING_IDENTITY || s.contractAudience !== CREW_RECEIVER_AUDIENCE ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s.keyId) || !ref(s.callerScope) ||
        !Number.isSafeInteger(s.registrationVersion) || s.registrationVersion < 1 || !s.actions.length || new Set(s.actions).size !== s.actions.length || s.actions.some(a => !actions.includes(a)) ||
        s.privateKey?.type !== 'private' || s.privateKey.asymmetricKeyType !== 'rsa' || (s.privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
        !Number.isSafeInteger(s.overallMs) || s.overallMs < 1 || s.overallMs > 3000) throw unavailable();
    let inFlight = false, quarantined = false;
    const gate = () => {enabled(env); if (origin.protocol === 'http:' && env.NODE_ENV !== 'test') throw unavailable(); localCheck(p.assert);}; gate();
    const call = async (source: AssignmentWork, action: AssignmentReceiverAction, outer?: AbortSignal): Promise<AssignmentOutcome> => {
      let work: AssignmentWork;
      try {gate(); work = Object.freeze(assignmentWorkSchema.parse(source)); revision('gzs1', work.shiftRevision);
        if (work.callerScope !== s.callerScope || !s.actions.includes(action) || inFlight || outer?.aborted) throw unavailable();
      } catch {throw unavailable();}
      inFlight = true;
      const controller = new AbortController(), signal = AbortSignal.any([controller.signal, ...(outer ? [outer] : [])]);
      const end = performance.now() + s.overallMs, signingEnd = Math.min(end, performance.now() + 400);
      const check = () => {signal.throwIfAborted(); if (performance.now() >= end) throw unavailable(); gate(); localCheck(() => p.require(work, action));};
      let trustedError: HttpException | undefined;
      let timer = setTimeout(() => controller.abort(), Math.min(400, s.overallMs));
      const operation = (async () => {
        let reservation: Awaited<ReturnType<AssignmentTransportPorts['reserve']>> | undefined, settlementStarted = false;
        const settle = async () => {
          if (!reservation || settlementStarted) return;
          settlementStarted = true;
          try {await reservation.settle();} catch {quarantined = true; throw unavailable();}
        };
        try {
          check(); reservation = await p.reserve(work, action, signal); check(); localCheck(reservation.assertCurrent.bind(reservation));
          const now = Math.floor(Date.now() / 1000), jti = randomBytes(16).toString('hex');
          const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
          const bytes = Buffer.from(encode({alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: s.keyId}) + '.' +
            encode({iss: s.issuer, sub: s.subject, aud: s.contractAudience, iat: now, exp: now + 30, jti}));
          const signed = await p.sign(bytes); check(); localCheck(reservation.assertCurrent.bind(reservation));
          if (!Buffer.isBuffer(signed) || !verify('sha256', bytes, {key: createPublicKey(s.privateKey), padding: constants.RSA_PKCS1_PADDING}, signed)) throw unavailable();
          if (performance.now() >= signingEnd) throw unavailable();
          const proof = bytes.toString() + '.' + signed.toString('base64url');
          clearTimeout(timer);
          // Reserve at most 500ms of the remaining overall deadline for local
          // settlement. HTTP includes DNS/TLS, receiver execution and full body.
          const reserveMs = Math.min(500, Math.floor(s.overallMs / 6)), remaining = end - performance.now() - reserveMs;
          if (remaining < 1) throw unavailable();
          const httpEnd = Math.min(end - reserveMs, performance.now() + 2100);
          timer = setTimeout(() => controller.abort(), Math.min(2100, remaining));
          const submit = action === 'RESOLVE_CREW_OWNER_ASSOCIATION';
          const body = submit ? Buffer.from(JSON.stringify(work)) : undefined;
          if (body && body.length > 4096) throw unavailable();
          const reply = await exchange(new URL('/internal/v1/contracts/crew/operations/' + work.operationId + (submit ? '/resolve' : ''), origin), submit ? 'POST' : 'GET', proof, body, signal);
          check(); if (performance.now() >= httpEnd) throw unavailable(); localCheck(reservation.assertCurrent.bind(reservation));
          clearTimeout(timer); timer = setTimeout(() => controller.abort(), Math.max(1, end - performance.now()));
          let result: AssignmentOutcome | undefined, mapped: HttpException | undefined;
          if (reply.status === 200) {
            result = parseAssignmentOutcome(reply.body, work);
            if (result.status === 'CONFIRMED') {revision('gza1', result.confirmation.assignmentRevision); revision('gzc1', result.confirmation.acceptedContractRevision); Object.freeze(result.confirmation);}
            Object.freeze(result.work); Object.freeze(result);
          } else {
            const value = exactAssignmentJson(reply.body) as {code?: unknown};
            if (Object.keys(value).length !== 1) throw unavailable();
            const code = value.code;
            if ((reply.status === 401 && code === 'SESSION_INVALID') || (reply.status === 403 && code === 'FORBIDDEN') ||
                (reply.status === 404 && code === 'NOT_FOUND') || (reply.status === 409 && code === 'CONFLICT')) mapped = trustedError = new HttpException({code}, reply.status);
            else throw unavailable();
          }
          check(); localCheck(reservation.assertCurrent.bind(reservation));
          await settle();
          check();
          if (mapped) throw mapped;
          return result!;
        } finally {if (!settlementStarted) await settle();}
      })();
      void operation.then(() => {if (!quarantined) inFlight = false;}, () => {if (!quarantined) inFlight = false;});
      try {
        return await new Promise<AssignmentOutcome>((resolve, reject) => {
          const stop = () => reject(unavailable());
          operation.then(v => {signal.removeEventListener('abort', stop); try {check(); resolve(v);} catch {reject(unavailable());}}, e => {
            signal.removeEventListener('abort', stop);
            try {check();} catch {reject(unavailable()); return;}
            if (e === trustedError && trustedError !== undefined) reject(trustedError); else reject(unavailable());
          });
          if (signal.aborted) stop(); else signal.addEventListener('abort', stop, {once: true});
        });
      } finally {clearTimeout(timer); controller.abort();}
    };
    return Object.freeze({submit: (work: AssignmentWork, signal?: AbortSignal) => call(work, actions[0], signal),
      lookup: (work: AssignmentWork, signal?: AbortSignal) => call(work, actions[1], signal)});
  } catch {throw unavailable();}
}
