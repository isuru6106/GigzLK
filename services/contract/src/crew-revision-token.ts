import { BadRequestException } from '@nestjs/common';
const prefixes = Object.freeze({ SHIFT: 'gzs1', ASSIGNMENT: 'gza1', CONTRACT: 'gzc1' });
// Syntax only. Neither equality nor possession establishes issuer, freshness,
// owner/session authority, restore safety or permission to dispatch.
export function crewRevisionToken(kind: keyof typeof prefixes, value: unknown): string {
  if (!Object.hasOwn(prefixes, kind) || typeof value !== 'string' || value.length !== 48 ||
      !value.startsWith(prefixes[kind] + '.') || !/^[A-Za-z0-9_-]{43}$/.test(value.slice(5))) {
    throw new BadRequestException({ code: 'INVALID_REQUEST' });
  }
  const bytes = Buffer.from(value.slice(5), 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== value.slice(5)) {
    throw new BadRequestException({ code: 'INVALID_REQUEST' });
  }
  return value;
}
