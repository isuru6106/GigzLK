import { createPublicKey, type KeyObject } from 'node:crypto';
import { parseStrictJsonObject, type MarketplaceAccessKeys } from './marketplace-access';

const refreshAge = 60_000;
const maximumAge = 300_000;
const refreshCooldown = 30_000;
const retrievalTimeout = 3_000;
const maximumBytes = 32_768;
const maximumKeys = 8;
const kidPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function canonicalInteger(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const bytes = Buffer.from(value, 'base64url');
  return bytes[0] !== 0 && bytes.toString('base64url') === value;
}

function validateKeys(bytes: Buffer): Map<string, KeyObject> {
  const jwks = parseStrictJsonObject(bytes);
  if (Object.keys(jwks).length !== 1 || !Array.isArray(jwks.keys) ||
      jwks.keys.length === 0 || jwks.keys.length > maximumKeys) {
    throw new Error('Invalid Auth key set');
  }

  const keys = new Map<string, KeyObject>();
  for (const value of jwks.keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid Auth key');
    }
    const { kty, use, alg, kid, n, e } = value as Record<string, unknown>;
    if (Object.keys(value).length !== 6 || kty !== 'RSA' || use !== 'sig' ||
        alg !== 'RS256' || typeof kid !== 'string' || !kidPattern.test(kid) ||
        keys.has(kid) || !canonicalInteger(n) || !canonicalInteger(e)) {
      throw new Error('Invalid Auth key');
    }
    const key = createPublicKey({ key: { kty, n, e }, format: 'jwk' });
    const exponent = key.asymmetricKeyDetails?.publicExponent ?? 0n;
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
        exponent < 3n || exponent % 2n === 0n ||
        ((Buffer.from(n, 'base64url').at(-1) ?? 0) & 1) === 0) {
      throw new Error('Auth key does not meet the RSA requirements');
    }
    keys.set(kid, key);
  }
  return keys;
}

async function readKeyResponse(response: Response): Promise<Buffer> {
  const encoding = response.headers.get('content-encoding');
  if (!response.ok || !response.body || (encoding && encoding.toLowerCase() !== 'identity')) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('Auth key discovery response unavailable');
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error('Auth key discovery response exceeds its byte limit');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export class AuthJwksResolver implements MarketplaceAccessKeys {
  private readonly endpoint: URL;
  private cache?: { keys: Map<string, KeyObject>; loadedAt: number };
  private lastAttempt = -Infinity;
  private refreshing?: Promise<void>;

  constructor(endpoint: string, private readonly clock: () => number = () => performance.now()) {
    const url = new URL(endpoint);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash ||
        url.pathname !== '/.well-known/jwks.json') {
      throw new Error('Invalid Auth JWKS endpoint');
    }
    this.endpoint = url;
  }

  async get(kid: string): Promise<KeyObject | null> {
    const now = this.clock();
    const cached = this.cache?.keys.get(kid);
    if (cached && this.cache && now - this.cache.loadedAt < refreshAge) {
      return cached;
    }

    if (!this.refreshing && now - this.lastAttempt >= refreshCooldown) {
      this.lastAttempt = now;
      this.refreshing = this.refresh().finally(() => { this.refreshing = undefined; });
    }
    if (this.refreshing) {
      try {
        await this.refreshing;
        return this.cache?.keys.get(kid) ?? null;
      } catch {
        // A failed refresh never extends the validated snapshot's use.
      }
    }

    if (this.cache && this.clock() - this.cache.loadedAt < maximumAge) {
      const fallback = this.cache.keys.get(kid);
      if (fallback) return fallback;
    }
    throw new Error('No usable Auth signing key');
  }

  // Explicit probe: a cached signing key is not live dependency readiness.
  async checkReadiness(): Promise<void> {
    await this.refresh();
  }

  private async refresh(): Promise<void> {
    const started = performance.now();
    const response = await fetch(this.endpoint, {
      redirect: 'error',
      headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
      signal: AbortSignal.timeout(retrievalTimeout),
    });
    const keys = validateKeys(await readKeyResponse(response));
    if (performance.now() - started >= retrievalTimeout) {
      throw new Error('Auth key discovery deadline elapsed');
    }
    this.cache = { keys, loadedAt: this.clock() };
  }
}
