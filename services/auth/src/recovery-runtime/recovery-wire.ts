import { BadRequestException } from '@nestjs/common';
import { visit } from 'jsonc-parser';
import type { AdmissionFenceBinding } from '../sessions/auth-admission-fence.service';

export const RECOVERY_CANCEL_PATH = '/internal/v1/auth/login/admissions/cancel';
export type RecoveryCancelRequest = Readonly<{
  grantId: string;
  grantVersion: number;
  reference: AdmissionFenceBinding;
}>;
export const canonicalUuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export function exact(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
export function text(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    value.trim() === value &&
    !Array.from(value).some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  );
}
export function parseUtcMilliseconds(value: unknown): Date {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    throw invalidWire();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value)
    throw invalidWire();
  return date;
}
export function parseBoundedJson(
  body: Buffer,
  limit: number,
): Record<string, unknown> {
  try {
    return parseJson(body, limit);
  } catch {
    throw invalidWire();
  }
}
function parseJson(body: Buffer, limit: number): Record<string, unknown> {
  if (!body.length || body.length > limit) throw invalidWire();
  const source = new TextDecoder('utf-8', { fatal: true }).decode(body);
  const value: unknown = JSON.parse(source);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalidWire();
  const stack: Set<string>[] = [];
  visit(
    source,
    {
      onObjectBegin() {
        stack.push(new Set());
      },
      onObjectProperty(key) {
        const keys = stack.at(-1);
        if (!keys || keys.has(key)) throw invalidWire();
        keys.add(key);
      },
      onObjectEnd() {
        stack.pop();
      },
      onError() {
        throw invalidWire();
      },
    },
    { disallowComments: true, allowTrailingComma: false },
  );
  return value as Record<string, unknown>;
}
function invalidWire() {
  return new BadRequestException({
    code: 'INVALID_RECOVERY_REQUEST',
    message: 'Recovery request is invalid.',
  });
}
export function parseRecoveryCancel(
  body: Buffer,
  limit: number,
): RecoveryCancelRequest {
  try {
    if (!body.length || body.length > limit) throw invalidWire();
    const value = parseBoundedJson(body, limit);
    if (
      !exact(value, ['grantId', 'grantVersion', 'reference']) ||
      !canonicalUuid(value.grantId) ||
      !Number.isSafeInteger(value.grantVersion) ||
      Number(value.grantVersion) < 1 ||
      Number(value.grantVersion) > 2147483647
    )
      throw invalidWire();
    const r = value.reference;
    if (
      !exact(r, [
        'callerIssuer',
        'audience',
        'contextBinding',
        'namespaceId',
        'epoch',
        'attemptComponent',
      ]) ||
      !text(r.callerIssuer) ||
      !text(r.contextBinding) ||
      r.audience !== 'MARKETPLACE' ||
      !canonicalUuid(r.namespaceId) ||
      !canonicalUuid(r.epoch) ||
      !canonicalUuid(r.attemptComponent)
    )
      throw invalidWire();
    return Object.freeze({
      grantId: value.grantId,
      grantVersion: Number(value.grantVersion),
      reference: Object.freeze({
        callerIssuer: r.callerIssuer,
        audience: 'MARKETPLACE',
        contextBinding: r.contextBinding,
        namespaceId: r.namespaceId,
        epoch: r.epoch,
        attemptComponent: r.attemptComponent,
      }),
    });
  } catch {
    throw invalidWire();
  }
}
