import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { constants, verify, type KeyObject } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { visit } from 'jsonc-parser';
import { Pool } from 'pg';
import { resolveContractRead } from './contract-scopes';
import type { ContractServiceAuthority } from './contracts';

export interface TrustedOperationsService {
  issuer: string;
  subject: string;
  audience: string;
  keys: ReadonlyMap<string, KeyObject>;
}

const kidPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function invalid(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'SERVICE_AUTH_INVALID',
    message: 'Service authentication is invalid',
  });
}

function segment(value: string, limit: number): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw invalid();
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length > limit || bytes.toString('base64url') !== value)
    throw invalid();
  return bytes;
}

function json(bytes: Buffer): Record<string, unknown> {
  try {
    const text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw invalid();
    const keys: Set<string>[] = [];
    visit(text, {
      onObjectBegin: () => {
        keys.push(new Set());
      },
      onObjectProperty: (key) => {
        const object = keys.at(-1);
        if (!object || object.has(key)) throw invalid();
        object.add(key);
      },
      onObjectEnd: () => {
        keys.pop();
      },
      onError: () => {
        throw invalid();
      },
    });
    return value as Record<string, unknown>;
  } catch {
    throw invalid();
  }
}

function timing(iat: unknown, exp: unknown) {
  if (
    typeof iat !== 'number' ||
    typeof exp !== 'number' ||
    !Number.isSafeInteger(iat) ||
    !Number.isSafeInteger(exp) ||
    iat < 0 ||
    exp < 0 ||
    exp <= iat ||
    exp - iat > 60
  )
    throw invalid();
  const now = Date.now() / 1000;
  if (iat > now + 5 || now - iat > 65 || now >= exp + 5) throw invalid();
}

export class ContractAssertionVerifier {
  private readonly trusted: TrustedOperationsService;
  constructor(
    private readonly pool: Pool,
    trusted: TrustedOperationsService,
  ) {
    if (
      [trusted.issuer, trusted.subject, trusted.audience].some(
        (v) => typeof v !== 'string' || !v || v.trim() !== v,
      ) ||
      trusted.issuer.length > 255 ||
      !trusted.keys.size
    )
      throw Error('Invalid Contract trust');
    const keys = new Map(trusted.keys);
    for (const [kid, key] of keys)
      if (
        !kidPattern.test(kid) ||
        key.type !== 'public' ||
        key.asymmetricKeyType !== 'rsa' ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      )
        throw Error('Invalid Contract key');
    this.trusted = Object.freeze({ ...trusted, keys });
  }
  async admit(
    proof: unknown,
  ): Promise<
    Readonly<{
      issuer: string;
      subject: string;
      audience: string;
      issuedAt: number;
      expiresAt: number;
      keyId: string;
      assertionId: string;
    }>
  > {
    if (!proof || typeof proof !== 'object') throw invalid();
    const request = proof as IncomingMessage;
    if (
      !Array.isArray(request.rawHeaders) ||
      request.rawHeaders.some((value) => typeof value !== 'string') ||
      request.rawHeaders.length % 2 !== 0
    )
      throw invalid();
    const headers: string[] = [];
    for (let i = 0; i < request.rawHeaders.length; i += 2) {
      if (request.rawHeaders[i].toLowerCase() === 'authorization')
        headers.push(request.rawHeaders[i + 1]);
    }
    if (headers.length !== 1 || headers[0].length > 4103) throw invalid();
    const bearer = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(headers[0]);
    if (!bearer || bearer[0] !== headers[0]) throw invalid();
    const parts = bearer[1].split('.');
    if (parts.length !== 3) throw invalid();
    const header = json(segment(parts[0], 512));
    const claims = json(segment(parts[1], 2048));
    const signature = segment(parts[2], 4096);
    if (
      Object.keys(header).length !== 3 ||
      header.alg !== 'RS256' ||
      header.typ !== 'gigzlk-service-assertion+jwt' ||
      typeof header.kid !== 'string' ||
      !kidPattern.test(header.kid)
    )
      throw invalid();
    const key = this.trusted.keys.get(header.kid);
    if (
      !key ||
      !verify(
        'sha256',
        Buffer.from(parts[0] + '.' + parts[1], 'ascii'),
        { key, padding: constants.RSA_PKCS1_PADDING },
        signature,
      )
    )
      throw invalid();
    if (
      claims.iss !== this.trusted.issuer ||
      claims.sub !== this.trusted.subject ||
      claims.aud !== this.trusted.audience ||
      typeof claims.jti !== 'string' ||
      !/^[0-9a-f]{32}$/.test(claims.jti)
    )
      throw invalid();
    timing(claims.iat, claims.exp);

    try {
      await this.pool.query(
        'INSERT INTO contract_service_assertion_replay (issuer, jti, expires_at) VALUES ($1, $2, $3)',
        [
          this.trusted.issuer,
          claims.jti,
          new Date((claims.exp as number) * 1000),
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw invalid();
      throw new ServiceUnavailableException({
        code: 'CONTRACT_UNAVAILABLE',
        message: 'Service authentication unavailable',
      });
    }
    // Keep consumed identifiers even if the assertion expires while its insert waits.
    timing(claims.iat, claims.exp);
    return Object.freeze({
      issuer: this.trusted.issuer,
      subject: this.trusted.subject,
      audience: this.trusted.audience,
      issuedAt: claims.iat as number,
      expiresAt: claims.exp as number,
      keyId: header.kid as string,
      assertionId: claims.jti as string,
    });
  }
}
export class OperationsAssignmentAuthority implements ContractServiceAuthority {
  private readonly verifier: ContractAssertionVerifier;
  constructor(
    pool: Pool,
    trusted: TrustedOperationsService,
    private readonly allowResource: (id: string) => Promise<boolean>,
  ) {
    if (typeof allowResource !== 'function')
      throw Error('Invalid resource authority');
    this.verifier = new ContractAssertionVerifier(pool, trusted);
  }
  async requireOperation(
    proof: unknown,
    operation: 'RECORD_ACCEPTANCE' | 'READ_ASSIGNMENT',
    resourceId: string,
  ): Promise<void> {
    const claims = await this.verifier.admit(proof);
    const request = proof as IncomingMessage;
    const target = resolveContractRead(request.method, request.url);
    if (
      operation !== 'READ_ASSIGNMENT' ||
      !target ||
      target.assignmentId !== resourceId
    ) {
      throw new ForbiddenException({
        code: 'SERVICE_ACCESS_DENIED',
        message: 'Service permission denied',
      });
    }
    let allowed: boolean;
    try {
      allowed = await this.allowResource(resourceId);
    } catch {
      throw new ServiceUnavailableException({
        code: 'CONTRACT_UNAVAILABLE',
        message: 'Assignment authorization unavailable',
      });
    }
    timing(claims.issuedAt, claims.expiresAt);
    if (allowed !== true)
      throw new ForbiddenException({
        code: 'SERVICE_ACCESS_DENIED',
        message: 'Service permission denied',
      });
  }
}

export const parseContractObject = (bytes: Buffer) => json(bytes);
