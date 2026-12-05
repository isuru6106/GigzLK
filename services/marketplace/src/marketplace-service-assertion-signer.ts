import { constants, randomBytes, sign, type KeyObject } from 'node:crypto';

export class MarketplaceServiceAssertionSigner {
  constructor(
    private readonly identity: Readonly<{ issuer: string; subject: string; audience: string; kid: string }>,
    private readonly privateKey: KeyObject,
  ) {
    this.identity = Object.freeze({ ...identity });
    if (Object.values(this.identity).some(value => !value || value.trim() !== value) ||
        identity.issuer.length > 255 ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(identity.kid) ||
        privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'rsa' ||
        (privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
      throw new Error('Invalid Marketplace assertion signing configuration');
    }
  }

  async issue(signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const header = encode({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: this.identity.kid });
    const payload = encode({
      iss: this.identity.issuer, sub: this.identity.subject, aud: this.identity.audience,
      jti: randomBytes(16).toString('hex'), iat: now, exp: now + 30,
    });
    if (Buffer.from(header, 'base64url').length > 512 ||
        Buffer.from(payload, 'base64url').length > 2048) throw new Error('Assertion exceeds limits');
    const input = header + '.' + payload;
    const signature = sign('sha256', Buffer.from(input, 'ascii'), {
      key: this.privateKey, padding: constants.RSA_PKCS1_PADDING,
    });
    signal.throwIfAborted();
    const token = input + '.' + signature.toString('base64url');
    if (token.length > 4096) throw new Error('Assertion exceeds limits');
    return token;
  }
}
