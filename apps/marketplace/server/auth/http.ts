import 'server-only';
import { parse, visit, type ParseError } from 'jsonc-parser';
import { MarketplaceAuth, type Result } from './orchestrator.ts';
import type { Credentials, Dependencies } from './ports.ts';

const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
// A fresh response is constructed; no Auth headers, cookies, Date or error
// objects can pass through. No identifiers or credentials are browser fields.
function response(result: Result) { return Response.json({ code: result.code,...(result.status===200&&result.code==='AUTHENTICATED'&&result.profileFacts?{profileFacts:result.profileFacts}:{}) }, { status: result.status, headers: noStore }); }
function safeOrigin(configured: string | undefined): string | null {
  try {
    if (!configured) return null;
    const url = new URL(configured);
    if (url.origin !== configured || !['http:', 'https:'].includes(url.protocol)) return null;
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}
async function credentials(request: Request): Promise<Credentials | null> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const errors: ParseError[] = [];
    const names = new Set<string>();
    let duplicate = false;
    visit(text, { onObjectProperty: name => { if (names.has(name)) duplicate = true; names.add(name); } });
    const value: unknown = parse(text, errors, { disallowComments: true, allowTrailingComma: false });
    if (errors.length || duplicate || !value || typeof value !== 'object' || Array.isArray(value)) return null;
    const input = value as Record<string, unknown>;
    if (Object.keys(input).length !== 2 || typeof input.email !== 'string' || typeof input.password !== 'string' ||
      !input.email.length || input.email.length > 254 || !input.password.length || input.password.length > 1024) return null;
    return Object.freeze({ email: input.email, password: input.password });
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export function createAuthHandlers(deps: Dependencies, configuredOrigin?: string) {
  const origin = safeOrigin(configuredOrigin);
  const orchestrator = new MarketplaceAuth(deps);
  async function mutation(request: Request, action: 'LOGIN' | 'LOGOUT') {
    if (request.method !== 'POST') return response({ status: 405, code: 'METHOD_NOT_ALLOWED' });
    if (!origin) return response({ status: 503, code: 'AUTH_UNAVAILABLE' });
    if (request.headers.get('origin') !== origin) return response({ status: 403, code: 'ORIGIN_DENIED' });
    try {
      // The orchestrator resolves one grant and checks CSRF against that SAME
      // binding before invoking this lazy credential reader. No bootstrap or
      // token-generation protocol is invented; production authority denies.
      if (action === 'LOGOUT') return response(await orchestrator.logout(request));
      return response(await orchestrator.login(request, () => credentials(request)));
    } catch { return response({ status: 503, code: 'AUTH_UNAVAILABLE' }); }
  }
  return {
    login: (request: Request) => mutation(request, 'LOGIN'),
    session: async (request: Request) => response(request.method === 'GET' ? await orchestrator.session(request) : { status: 405, code: 'METHOD_NOT_ALLOWED' }),
    logout: (request: Request) => mutation(request, 'LOGOUT'),
  };
}
