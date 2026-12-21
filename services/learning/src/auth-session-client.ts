import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { constants, randomBytes, sign, type KeyObject } from 'node:crypto';
import { visit } from 'jsonc-parser';
import { reviewedGate } from './runtime-boundary';

export type LearningSessionFacts = Readonly<{
  status: 'ACTIVE'; accountId: string; sessionId: string;
  audience: 'marketplace'; sessionExpiresAt: number;
}>;
export interface LearningSessionLookup {
  // Facts only. Never grants READ/READ_PROGRESS/DISCLOSE or a learner role.
  check(accessToken: string, signal: AbortSignal): Promise<LearningSessionFacts>;
}
export type LearningSessionSettings = Readonly<{
  authOrigin: string; allowLoopbackHttp?: boolean;
  issuer: string; subject: string; authAudience: string;
  keyId: string; privateKey: KeyObject; timeoutMs: number; maxInFlight: number;
}>;
const unavailable = () => new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
function record(text: string): Record<string, unknown> {
  const stack: Set<string>[] = [];
  visit(text, { onObjectBegin: () => { stack.push(new Set()); },
    onObjectProperty: key => { if (stack.at(-1)!.has(key)) throw unavailable(); stack.at(-1)!.add(key); },
    onObjectEnd: () => { stack.pop(); }, onError: () => { throw unavailable(); },
  }, { disallowComments: true, allowTrailingComma: false });
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
  return value as Record<string, unknown>;
}
export function createLearningSessionClient(
  env: NodeJS.ProcessEnv, input: LearningSessionSettings, assertRegistrationCurrent: () => void,
): LearningSessionLookup {
  const gate = reviewedGate(env, assertRegistrationCurrent);
  const current = () => { try { gate(); } catch (error) {
    if (error instanceof HttpException && [401,403,503].includes(error.getStatus())) throw error;
    throw unavailable();
  } };
  const s = Object.freeze({ ...input }), url = new URL(s.authOrigin);
  if (url.origin !== s.authOrigin || url.username || url.password ||
      (url.protocol !== 'https:' && !(s.allowLoopbackHttp === true && url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))) ||
      [s.issuer,s.subject,s.authAudience].some(v => !v || v.trim() !== v || v.length > 255 || /[\u0000-\u001f\u007f]/.test(v)) ||
      ['marketplace','MARKETPLACE','admin','ADMIN'].includes(s.authAudience) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s.keyId) ||
      s.privateKey?.type !== 'private' || s.privateKey.asymmetricKeyType !== 'rsa' || (s.privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
      !Number.isSafeInteger(s.timeoutMs) || s.timeoutMs < 1 || s.timeoutMs > 3000 ||
      !Number.isSafeInteger(s.maxInFlight) || s.maxInFlight < 1 || s.maxInFlight > 32) throw unavailable();
  current(); let inFlight = 0;
  return Object.freeze({ async check(accessToken: string, callerSignal: AbortSignal) {
    current(); callerSignal.throwIfAborted();
    if (!/^[\x21-\x7e]{1,16384}$/.test(accessToken) || inFlight >= s.maxInFlight) throw unavailable();
    inFlight++;
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, callerSignal]);
    const timer = setTimeout(() => controller.abort(), s.timeoutMs);
    let signing: Promise<Buffer> | undefined, signingSettled = false;
    try {
      const now = Math.floor(Date.now()/1000), encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const h = encode({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid:s.keyId});
      const p = encode({iss:s.issuer,sub:s.subject,aud:s.authAudience,iat:now,exp:now+30,jti:randomBytes(16).toString('hex')});
      const data = h+'.'+p;
      signing = new Promise<Buffer>((resolve,reject) => sign('sha256',Buffer.from(data,'ascii'),
        {key:s.privateKey,padding:constants.RSA_PKCS1_PADDING},(error,bytes) => error ? reject(error) : resolve(bytes)));
      // Crypto work cannot be cancelled. Bound caller waiting, consume late errors,
      // and retain its capacity slot until the underlying signing work settles.
      const signature = await new Promise<Buffer>((resolve,reject) => {
        const aborted = () => reject(unavailable());
        signing!.then(bytes => {
          signingSettled = true; signal.removeEventListener('abort',aborted); resolve(bytes);
        }, error => {
          signingSettled = true; signal.removeEventListener('abort',aborted); reject(error);
        });
        if (signal.aborted) aborted();
        else signal.addEventListener('abort',aborted,{once:true});
      });
      signal.throwIfAborted(); current();
      const response = await fetch(s.authOrigin+'/internal/v1/auth/session/check', {
        method:'POST',redirect:'error',signal,headers:{Authorization:'Bearer '+data+'.'+signature.toString('base64url'),
          'Content-Type':'application/json','Accept-Encoding':'identity','Cache-Control':'no-store'},body:JSON.stringify({accessToken}),
      });
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'') ||
          (response.headers.get('content-encoding')??'identity') !== 'identity' ||
          !(response.headers.get('cache-control')??'').split(',').some(v=>v.trim().toLowerCase()==='no-store')) throw unavailable();
      const reader = response.body?.getReader(); if (!reader) throw unavailable();
      const chunks: Uint8Array[] = []; let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        size += part.value.length; if (size > 8192) { void reader.cancel().catch(()=>{}); throw unavailable(); } chunks.push(part.value); }
      } finally { reader.releaseLock(); }
      signal.throwIfAborted(); current();
      const body = record(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      if (response.status===401 && body.code==='SESSION_INVALID') throw new HttpException({code:'SESSION_INVALID'},401);
      // Dependency service proof/permission failures never imply invalid user credentials.
      if (response.status!==200 || Object.keys(body).sort().join() !== 'accountId,audience,authenticationMethods,sessionExpiresAt,sessionId,status' ||
          body.status!=='ACTIVE' || !uuid(body.accountId) || !uuid(body.sessionId) || body.audience!=='marketplace' ||
          JSON.stringify(body.authenticationMethods)!=='["PASSWORD"]' || typeof body.sessionExpiresAt!=='string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.sessionExpiresAt) ||
          new Date(body.sessionExpiresAt).toISOString()!==body.sessionExpiresAt || Date.parse(body.sessionExpiresAt)<=Date.now()) throw unavailable();
      return Object.freeze({status:'ACTIVE' as const,accountId:body.accountId,sessionId:body.sessionId,audience:'marketplace' as const,
        sessionExpiresAt:Date.parse(body.sessionExpiresAt)});
    } catch (error) {
      if (error instanceof HttpException && error.getStatus()===401) throw error;
      throw unavailable();
    } finally {
      clearTimeout(timer); controller.abort();
      if (signing && !signingSettled) void signing.then(() => { inFlight--; }, () => { inFlight--; });
      else inFlight--;
    }
  } });
}
