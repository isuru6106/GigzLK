import { BadRequestException } from '@nestjs/common';
import * as argon2 from 'argon2';

// Shared by internal change/reset; match registration's character bounds.
export function assertNewPassword(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length > 256 ||
    Buffer.from(value, 'utf8').toString('utf8') !== value ||
    Array.from(value).length < 15 ||
    Array.from(value).length > 128
  ) {
    throw new BadRequestException({
      code: 'INVALID_NEW_PASSWORD',
      message: 'New password is invalid.',
    });
  }
}

export function hashNewPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}
