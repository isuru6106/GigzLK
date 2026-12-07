import { Injectable } from '@nestjs/common';
import { readFileSync, statSync } from 'node:fs';
import {
  buildTrustedAssertionIssuers,
  type AssertionIssuerConfig,
} from '../service-auth/assertion-trusted-issuers';
import {
  exact,
  text,
  canonicalUuid,
  RECOVERY_CANCEL_PATH,
  parseBoundedJson,
} from './recovery-wire';

export type RecoveryRegistration = AssertionIssuerConfig &
  Readonly<{
    grantIssuer: string;
    method: 'POST';
    path: typeof RECOVERY_CANCEL_PATH;
    action: 'CANCEL_LOGIN';
    scope: 'EXACT_ADMISSION';
    delegation: 'INDEPENDENT_WORKER';
  }>;
export type RecoveryBudgets = Readonly<{
  bodyBytes: number;
  overallMs: number;
  maxWaitMs: number;
  transactionMs: number;
  statementMs: number;
  lockMs: number;
  maxInFlight: number;
  maxGrantAgeMs: number;
  fenceGlobal: number;
  fencePerCaller: number;
}>;
export type RecoveryConfig = Readonly<{
  restoreEpoch: string;
  registrations: readonly RecoveryRegistration[];
  budgets: RecoveryBudgets;
}>;
const budgetKeys = [
  'bodyBytes',
  'overallMs',
  'maxWaitMs',
  'transactionMs',
  'statementMs',
  'lockMs',
  'maxInFlight',
  'maxGrantAgeMs',
  'fenceGlobal',
  'fencePerCaller',
] as const;
export function parseRecoveryConfig(value: unknown): RecoveryConfig {
  try {
    if (
      !exact(value, ['restoreEpoch', 'registrations', 'budgets']) ||
      !canonicalUuid(value.restoreEpoch) ||
      !Array.isArray(value.registrations) ||
      !value.registrations.length ||
      value.registrations.length > 16 ||
      !exact(value.budgets, budgetKeys)
    )
      throw new Error();
    const b = value.budgets;
    for (const key of budgetKeys)
      if (
        !Number.isSafeInteger(b[key]) ||
        Number(b[key]) < 1 ||
        Number(b[key]) > 2147483647
      )
        throw new Error();
    const budgets = b as unknown as RecoveryBudgets;
    if (
      budgets.bodyBytes > 4096 ||
      budgets.maxInFlight > 64 ||
      budgets.lockMs >= budgets.statementMs ||
      budgets.statementMs >= budgets.transactionMs ||
      budgets.overallMs <
        2000 + 2 * (budgets.maxWaitMs + budgets.transactionMs) ||
      budgets.fencePerCaller > budgets.fenceGlobal
    )
      throw new Error();
    const registrations: RecoveryRegistration[] = [];
    for (const entry of value.registrations) {
      if (
        !exact(entry, [
          'issuer',
          'subject',
          'audience',
          'keys',
          'grantIssuer',
          'method',
          'path',
          'action',
          'scope',
          'delegation',
        ]) ||
        ![entry.issuer, entry.subject, entry.audience, entry.grantIssuer].every(
          text,
        ) ||
        ['MARKETPLACE', 'marketplace', 'admin', 'ADMIN'].includes(
          String(entry.audience),
        ) ||
        entry.method !== 'POST' ||
        entry.path !== RECOVERY_CANCEL_PATH ||
        entry.action !== 'CANCEL_LOGIN' ||
        entry.scope !== 'EXACT_ADMISSION' ||
        entry.delegation !== 'INDEPENDENT_WORKER' ||
        !Array.isArray(entry.keys) ||
        !entry.keys.length ||
        entry.keys.length > 4
      )
        throw new Error();
      const keys = entry.keys.map((key: unknown) => {
        if (
          !exact(key, ['kid', 'pem']) ||
          !text(key.kid) ||
          typeof key.pem !== 'string' ||
          key.pem.length > 8192
        )
          throw new Error();
        return Object.freeze({ kid: key.kid, pem: key.pem });
      });
      registrations.push(
        Object.freeze({
          issuer: String(entry.issuer),
          subject: String(entry.subject),
          audience: String(entry.audience),
          grantIssuer: String(entry.grantIssuer),
          method: 'POST',
          path: RECOVERY_CANCEL_PATH,
          action: 'CANCEL_LOGIN',
          scope: 'EXACT_ADMISSION',
          delegation: 'INDEPENDENT_WORKER',
          keys: Object.freeze(keys),
        }),
      );
    }
    buildTrustedAssertionIssuers(registrations); // Existing RS256/key-ownership validation.
    return Object.freeze({
      restoreEpoch: value.restoreEpoch,
      registrations: Object.freeze(registrations),
      budgets: Object.freeze({ ...budgets }),
    });
  } catch {
    throw new Error('Invalid Auth recovery runtime configuration.');
  }
}

@Injectable()
export class RecoveryRuntimeConfig {
  readonly value: RecoveryConfig | null;
  constructor() {
    const file = process.env.AUTH_RECOVERY_REGISTRATIONS_FILE;
    if (file === undefined) {
      this.value = null;
      return;
    }
    try {
      if (!file.trim()) throw new Error();
      if (statSync(file).size > 131072) throw new Error();
      const raw = readFileSync(file);
      if (raw.length > 131072) throw new Error();
      this.value = parseRecoveryConfig(parseBoundedJson(raw, 131072));
      const existing = [
        process.env.AUTH_MARKETPLACE_BFF_ISSUER,
        process.env.AUTH_ADMIN_BFF_ISSUER,
        process.env.AUTH_MARKETPLACE_SERVICE_ISSUER,
        process.env.AUTH_OPERATIONS_SERVICE_ISSUER,
      ];
      if (this.value.registrations.some((row) => existing.includes(row.issuer)))
        throw new Error();
    } catch {
      throw new Error('Invalid Auth recovery runtime configuration.');
    }
  }
}
