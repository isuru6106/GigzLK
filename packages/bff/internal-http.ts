import { request as https } from 'node:https';
import { request as http } from 'node:http';
import { requestSpec, project, strictJson, WireError, type Inputs, type Outputs, type Operation, type Service } from './service-contracts.ts';
export type Budget = Readonly<{ signal: AbortSignal; remainingMs(): number; assertCurrent(): void }>;
export type UpstreamConfiguration = Readonly<{ origin: string; timeoutMs: number; maxInFlight: number; failureThreshold: number; cooldownMs: number; ca?: string; allowDisposableLoopback?: boolean; disposableSocketPath?: string }>;
export type ServiceCredentials = Readonly<{ authorization: string; serviceAssertion?: string }>;
// Only constructed for the allowlisted Marketplace jobs.list response below.
// Backend messages and arbitrary error codes never cross the browser boundary.
export class JobFilterUnavailableError extends WireError {}
export function createInternalClients(configurations: Partial<Record<Service, UpstreamConfiguration>>) {
  const states = new Map<Service, { config: UpstreamConfiguration; failures: number; until: number; inFlight: number }>();
  for (const [name, input] of Object.entries(configurations)) {
    const config = Object.freeze({ ...input }), origin = new URL(config.origin);
    if (origin.origin !== config.origin || origin.username || origin.password || (config.disposableSocketPath && !(config.allowDisposableLoopback === true && origin.protocol === 'https:' && origin.hostname === 'localhost' && (config.disposableSocketPath.startsWith('\\\\.\\pipe\\gigzlk-') || config.disposableSocketPath.startsWith('/')))) || (origin.protocol !== 'https:' && !(config.allowDisposableLoopback === true && origin.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(origin.hostname))) ||
      !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 6500 || !Number.isSafeInteger(config.maxInFlight) || config.maxInFlight < 1 || config.maxInFlight > 32 ||
      !Number.isSafeInteger(config.failureThreshold) || config.failureThreshold < 1 || !Number.isSafeInteger(config.cooldownMs) || config.cooldownMs < 1) throw new WireError();
    states.set(name as Service, { config, failures: 0, until: 0, inFlight: 0 });
  }
  return Object.freeze({
    inventory: () => Object.freeze([...states].map(([service, s]) => Object.freeze({ service, maxInFlight: s.config.maxInFlight, inFlight: s.inFlight }))),
    // Optional invocation-bound recipient check runs synchronously on raw server
    // data before the unchanged public projection; it never replaces projection.
    async call<O extends Operation>(operation: O, input: Inputs[O], budget: Budget, credentials: ServiceCredentials, validateResponse?: (value: unknown) => void): Promise<Outputs[O]> {
      budget = Object.freeze({ signal: budget.signal, assertCurrent: budget.assertCurrent.bind(budget), remainingMs: budget.remainingMs.bind(budget) });
      // Build/serialize before async work; callers cannot swap payload/reference.
      const snapshot = JSON.parse(JSON.stringify(input)) as Inputs[O], spec = requestSpec(operation, snapshot), state = states.get(spec.service);
      budget.assertCurrent();
      if (!state || state.inFlight >= state.config.maxInFlight || performance.now() < state.until) throw new WireError();
      const authorization = credentials.authorization, assertion = credentials.serviceAssertion;
      if (!/^Bearer [\x21-\x7e]{1,4096}$/.test(authorization) || (assertion !== undefined && !/^[\x21-\x7e]{1,8192}$/.test(assertion))) throw new WireError();
      const ms = Math.floor(Math.min(state.config.timeoutMs, budget.remainingMs())); if (!Number.isFinite(ms) || ms < 1) throw new WireError();
      const payload = spec.body === undefined ? undefined : JSON.stringify(spec.body); state.inFlight++;
      try {
        const value = await new Promise<unknown>((resolve, reject) => {
          const url = new URL(spec.path, state.config.origin), transport = url.protocol === 'https:' ? https : http;
          const headers = { accept: 'application/json', authorization, ...spec.headers, ...(assertion ? { 'x-service-assertion': assertion } : {}),
            ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}) };
          const req = transport(url, { method: spec.method, headers, agent: false, ...(state.config.disposableSocketPath ? { socketPath: state.config.disposableSocketPath, servername: 'localhost' } : {}), ...(url.protocol === 'https:' && state.config.ca ? { ca: state.config.ca } : {}) });
          let finished = false;
          const end = (error?: Error, result?: unknown) => { if (finished) return; finished = true; if (timer) clearTimeout(timer); budget.signal.removeEventListener('abort', abort); if (error) { req.destroy(); reject(error); } else resolve(result); };
          const abort = () => end(new WireError());
          const timer = setTimeout(abort, ms); budget.signal.addEventListener('abort', abort, { once: true });
          req.on('error', (error: NodeJS.ErrnoException) => end(Object.assign(new WireError(), { causeCode: /^[A-Z0-9_]{1,64}$/.test(error.code ?? '') ? error.code : 'NETWORK' })));
          req.on('response', res => {
            const status = res.statusCode ?? 503;
            if (status === 503 && operation === 'jobs.list') {
              if (!/^application\/json(?:\s*;|$)/i.test(String(res.headers['content-type'] ?? ''))) { res.destroy(); end(new WireError()); return; }
              const chunks: Buffer[] = []; let size = 0;
              res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 4096) { res.destroy(); end(new WireError()); } else chunks.push(chunk); });
              res.on('error', () => end(new WireError())); res.on('aborted', () => end(new WireError()));
              res.on('end', () => { try {
                budget.assertCurrent();
                const value = strictJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
                end(value && typeof value === 'object' && !Array.isArray(value) && (value as { code?: unknown }).code === 'JOB_FILTER_NOT_AVAILABLE'
                  ? new JobFilterUnavailableError() : new WireError());
              } catch { end(new WireError()); } });
              return;
            }
            if (status === 401 || status === 403) {
              // Service admission failure must never invalidate the user's session.
              // Parse only a bounded stable code; never forward backend text/data.
              const chunks: Buffer[] = []; let size = 0;
              res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 4096) { res.destroy(); end(new WireError()); } else chunks.push(chunk); });
              res.on('error', () => end(new WireError())); res.on('aborted', () => end(new WireError()));
              res.on('end', () => { try {
                if (!size) { end(new WireError(status === 403 ? 403 : 503)); return; }
                const value = strictJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as { code?: unknown };
                const code = value?.code;
                end(new WireError(code === 'SERVICE_AUTH_INVALID' || code === 'SERVICE_ACCESS_DENIED' || status === 401 && code !== 'SESSION_INVALID' ? 503 : status));
              } catch { end(new WireError()); } });
              return;
            }
            if (status < 200 || status >= 300) { res.destroy(); end(new WireError([400, 404, 409, 422].includes(status) ? status : 503)); return; }
            if (!/^application\/json(?:\s*;|$)/i.test(String(res.headers['content-type'] ?? ''))) { res.destroy(); end(new WireError()); return; }
            const chunks: Buffer[] = []; let length = 0;
            res.on('data', (chunk: Buffer) => { length += chunk.length; if (length > 131072) { res.destroy(); end(new WireError()); } else chunks.push(chunk); });
            res.on('error', () => end(new WireError())); res.on('aborted', () => end(new WireError()));
            res.on('end', () => { try { budget.assertCurrent(); end(undefined, strictJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))); } catch { end(new WireError()); } });
          });
          if (budget.signal.aborted) abort(); else req.end(payload);
        });
        budget.assertCurrent();
        if (validateResponse) { const checked: unknown = validateResponse(value); if (checked !== undefined) { if (typeof (checked as {then?: unknown})?.then === 'function') void Promise.resolve(checked).catch(()=>{}); throw new WireError(); } }
        budget.assertCurrent(); const result = project(operation, value, snapshot); state.failures = 0; state.until = 0; return result;
      } catch (error) {
        const failure = error instanceof WireError ? error : new WireError();
        if (failure.status === 503 && ++state.failures >= state.config.failureThreshold) state.until = performance.now() + state.config.cooldownMs;
        throw failure;
      } finally { state.inFlight--; }
    },
  });
}
export type InternalClients = ReturnType<typeof createInternalClients>;
