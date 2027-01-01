import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { decodeCompactAssertion } from './assertion-compact';
import { validateAssertionHeader } from './assertion-header';
import { parseAssertionJson } from './assertion-json';
import { validateServiceAssertion } from './assertion-validator';

export type LearningRegistrationState = 'PENDING' | 'APPROVED' | 'REVOKED';
export type LearningOwnerAction = 'READ' | 'READ_PROGRESS' | 'DISCLOSE';
export type LearningIssuerKey = Readonly<{
  kid: string;
  publicKey: KeyObject;
  state: 'PENDING' | 'ACTIVE' | 'RETIRED';
  notBeforeMs: number;
  expiresAtMs: number;
}>;
export type LearningIssuerRecord = Readonly<{
  id: string;
  version: number;
  state: LearningRegistrationState;
  issuer: string;
  subject: string;
  notBeforeMs: number;
  expiresAtMs: number;
  keys: readonly LearningIssuerKey[];
}>;
export type LearningReceiverRecord = Readonly<{
  id: string;
  version: number;
  state: LearningRegistrationState;
  issuerId: string;
  issuerVersion: number;
  grantIssuer: string;
  grantIssuerVersion: number;
  receiverIssuer: string;
  receiverSubject: string;
  audience: string;
  authAudience: string;
  callerScope: string;
  restoreEpoch: string;
  notBeforeMs: number;
  expiresAtMs: number;
  permissions: readonly LearningOwnerAction[];
}>;
export type LearningOwnerTarget = Readonly<{
  method: 'GET';
  path: string;
  courseId: string;
  learnerId: string;
  sessionId: string;
  actions: readonly LearningOwnerAction[];
}>;
export type LearningInvocationEvidence = Readonly<{
  issuer: LearningIssuerRecord;
  receiver: LearningReceiverRecord;
  key: LearningIssuerKey;
  assertionId: string;
  issuedAt: number;
  expiresAt: number;
}>;
export type LearningOwnerGrant = Readonly<{
  grantIssuer: string;
  grantIssuerVersion: number;
  grantId: string;
  grantVersion: number;
  issuerId: string;
  issuerVersion: number;
  receiverId: string;
  receiverVersion: number;
  assertionId: string;
  keyId: string;
  target: LearningOwnerTarget;
  session: Readonly<{
    accountId: string;
    sessionId: string;
    expiresAtMs: number;
  }>;
  expiresAtMs: number;
  permissions: readonly LearningOwnerAction[];
  resource: 'PRESENT' | 'CONCEALED';
}>;
export type LearningOwnerEvidence = Readonly<{
  invocation: LearningInvocationEvidence;
  grant: LearningOwnerGrant;
}>;
export interface LearningOwnerRegistrationAuthority {
  // Independently protected current issuer/key/receiver versions, approval,
  // revocation and restore epoch; synchronous, local, no network/positive cache.
  assertRegistryCurrent(evidence: LearningInvocationEvidence): void;
  // Owner verifies retained original invocation/custody/delegation and native
  // Auth session facts. No accepting implementation is supplied here.
  resolve(
    evidence: LearningInvocationEvidence,
    target: LearningOwnerTarget,
    signal: AbortSignal,
  ): Promise<LearningOwnerGrant>;
  requireCurrent(
    phase: 'AUTHORIZE' | 'DISCLOSE',
    evidence: LearningOwnerEvidence,
    action: LearningOwnerAction,
  ): void;
}
export type LearningRegistrationAudit = Readonly<{
  phase: 'VERIFY' | 'AUTHORIZE' | 'CURRENT';
  result: 'DENIED';
  code: 'AUTH_UNAVAILABLE' | 'FORBIDDEN' | 'NOT_FOUND' | 'SESSION_INVALID';
}>;
const unavailable = () =>
  new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
const ref = (v: unknown): v is string =>
  typeof v === 'string' && /^[\x21-\x7e]{1,255}$/.test(v);
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const version = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= 2147483647;
function exact(v: unknown, names: string[]) {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).sort().join() !== names.sort().join()
  )
    throw unavailable();
}
function interval(start: number, end: number) {
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(end) ||
    end <= start
  )
    throw unavailable();
}
function sync(run: () => void) {
  const result: unknown = run();
  if (result !== undefined) {
    if (typeof (result as { then?: unknown })?.then === 'function')
      void Promise.resolve(result).catch(() => {});
    throw unavailable();
  }
}
function copyIssuer(r: LearningIssuerRecord): LearningIssuerRecord {
  exact(r, [
    'id',
    'version',
    'state',
    'issuer',
    'subject',
    'notBeforeMs',
    'expiresAtMs',
    'keys',
  ]);
  if (
    !ref(r.id) ||
    !version(r.version) ||
    !['PENDING', 'APPROVED', 'REVOKED'].includes(r.state) ||
    r.issuer !== 'urn:gigzlk:local:bff:marketplace' ||
    r.subject !== r.issuer ||
    !Array.isArray(r.keys) ||
    r.keys.length < 1 ||
    r.keys.length > 8
  )
    throw unavailable();
  interval(r.notBeforeMs, r.expiresAtMs);
  const keys = r.keys.map((k: LearningIssuerKey) => {
    exact(k, ['kid', 'publicKey', 'state', 'notBeforeMs', 'expiresAtMs']);
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(k.kid) ||
      !['PENDING', 'ACTIVE', 'RETIRED'].includes(k.state) ||
      k.publicKey?.type !== 'public' ||
      k.publicKey.asymmetricKeyType !== 'rsa' ||
      (k.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
    )
      throw unavailable();
    interval(k.notBeforeMs, k.expiresAtMs);
    return Object.freeze({ ...k });
  });
  if (new Set(keys.map((k) => k.kid)).size !== keys.length) throw unavailable();
  if (
    new Set(
      keys.map((k) =>
        k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      ),
    ).size !== keys.length
  )
    throw unavailable();
  return Object.freeze({ ...r, keys: Object.freeze(keys) });
}
function copyReceiver(r: LearningReceiverRecord): LearningReceiverRecord {
  exact(r, [
    'id',
    'version',
    'state',
    'issuerId',
    'issuerVersion',
    'grantIssuer',
    'grantIssuerVersion',
    'receiverIssuer',
    'receiverSubject',
    'audience',
    'authAudience',
    'callerScope',
    'restoreEpoch',
    'notBeforeMs',
    'expiresAtMs',
    'permissions',
  ]);
  if (
    ![r.id, r.issuerId].every(ref) ||
    !version(r.version) ||
    !version(r.issuerVersion) ||
    !ref(r.grantIssuer) ||
    !version(r.grantIssuerVersion) ||
    !['PENDING', 'APPROVED', 'REVOKED'].includes(r.state) ||
    r.receiverIssuer !== 'urn:gigzlk:local:service:learning' ||
    r.receiverSubject !== r.receiverIssuer ||
    r.audience !== 'urn:gigzlk:local:learning' ||
    r.authAudience !== 'urn:gigzlk:local:auth' ||
    r.callerScope !== 'marketplace-learning-read-v1' ||
    !uuid(r.restoreEpoch) ||
    !Array.isArray(r.permissions) ||
    !r.permissions.length ||
    new Set(r.permissions).size !== r.permissions.length ||
    r.permissions.some(
      (a: LearningOwnerAction) =>
        !['READ', 'READ_PROGRESS', 'DISCLOSE'].includes(a),
    )
  )
    throw unavailable();
  interval(r.notBeforeMs, r.expiresAtMs);
  return Object.freeze({
    ...r,
    permissions: Object.freeze([
      ...(r.permissions as readonly LearningOwnerAction[]),
    ]),
  });
}
function copyTarget(t: LearningOwnerTarget): LearningOwnerTarget {
  exact(t, ['method', 'path', 'courseId', 'learnerId', 'sessionId', 'actions']);
  if (t.method !== 'GET' || ![t.courseId, t.learnerId, t.sessionId].every(uuid))
    throw unavailable();
  const base = '/api/v1/learning/courses/' + t.courseId;
  const expected =
    t.path === base
      ? ['READ', 'DISCLOSE']
      : t.path === base + '/progress'
        ? ['READ_PROGRESS', 'DISCLOSE']
        : null;
  if (!expected || !isDeepStrictEqual(t.actions, expected)) throw unavailable();
  return Object.freeze({ ...t, actions: Object.freeze([...t.actions]) });
}
function safe(error: unknown): HttpException {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    const code =
      body && typeof body === 'object' && 'code' in body
        ? body.code
        : undefined;
    if (error.getStatus() === 401 && code === 'SESSION_INVALID')
      return new HttpException({ code: 'SESSION_INVALID' }, 401);
    if (error.getStatus() === 403 && code === 'FORBIDDEN')
      return new HttpException({ code: 'FORBIDDEN' }, 403);
    if (error.getStatus() === 404 && code === 'NOT_FOUND')
      return new HttpException({ code: 'NOT_FOUND' }, 404);
  }
  return unavailable();
}

// Not provided/imported by AppModule; no signing, replay consumption, custody
// decryption, HTTP endpoint or LearningBridgePorts composition is installed.
export class LearningDelegationRegistry {
  private readonly issuers: readonly LearningIssuerRecord[];
  private readonly receivers: readonly LearningReceiverRecord[];
  private readonly invocations = new WeakMap<
    object,
    LearningInvocationEvidence
  >();
  private readonly authorizations = new WeakMap<
    object,
    LearningOwnerEvidence
  >();
  private readonly attempted = new WeakSet<object>();
  private readonly settlements = new WeakMap<object, Promise<void>>();
  private inFlight = 0;
  constructor(
    issuers: readonly LearningIssuerRecord[] = [],
    receivers: readonly LearningReceiverRecord[] = [],
    private readonly authority?: LearningOwnerRegistrationAuthority,
    private readonly audit?: (event: LearningRegistrationAudit) => void,
    private readonly timeoutMs = 3000,
  ) {
    if (
      !Array.isArray(issuers) ||
      !Array.isArray(receivers) ||
      issuers.length > 8 ||
      receivers.length > 8 ||
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 3000
    )
      throw unavailable();
    this.issuers = Object.freeze(issuers.map(copyIssuer));
    this.receivers = Object.freeze(receivers.map(copyReceiver));
    if (
      new Set(this.issuers.map((i) => i.id)).size !== issuers.length ||
      new Set(this.receivers.map((r) => r.id)).size !== receivers.length
    )
      throw unavailable();
    if (
      this.receivers.some(
        (r) =>
          !this.issuers.some(
            (i) => i.id === r.issuerId && i.version === r.issuerVersion,
          ),
      )
    )
      throw unavailable();
  }
  private deny(
    error: unknown,
    phase: LearningRegistrationAudit['phase'],
  ): never {
    const clean = phase === 'VERIFY' ? unavailable() : safe(error),
      code = (
        clean.getResponse() as { code: LearningRegistrationAudit['code'] }
      ).code;
    // Audit receives fixed phase/result/code only. Sink failure cannot allow work.
    try {
      if (this.audit)
        sync(() =>
          this.audit!(Object.freeze({ phase, result: 'DENIED', code })),
        );
    } catch {
      throw unavailable();
    }
    throw clean;
  }
  private current(e: LearningInvocationEvidence) {
    if (!this.authority) throw unavailable();
    const now = Date.now();
    for (const r of [e.issuer, e.receiver])
      if (r.state !== 'APPROVED' || now < r.notBeforeMs || now >= r.expiresAtMs)
        throw unavailable();
    if (
      e.key.state !== 'ACTIVE' ||
      now < e.key.notBeforeMs ||
      now >= e.key.expiresAtMs ||
      now < e.issuedAt * 1000 ||
      e.issuedAt * 1000 <
        Math.max(
          e.issuer.notBeforeMs,
          e.receiver.notBeforeMs,
          e.key.notBeforeMs,
        ) ||
      now >= e.expiresAt * 1000
    )
      throw unavailable();
    try {
      sync(() => this.authority!.assertRegistryCurrent(e));
    } catch {
      throw unavailable();
    }
    if (
      Date.now() >=
      Math.min(
        e.issuer.expiresAtMs,
        e.receiver.expiresAtMs,
        e.key.expiresAtMs,
        e.expiresAt * 1000,
      )
    )
      throw unavailable();
  }
  verifyInvocation(token: string, receiverId: string): Readonly<object> {
    try {
      const receiver = this.receivers.find((r) => r.id === receiverId),
        issuer = this.issuers.find((i) => i.id === receiver?.issuerId);
      if (!receiver || !issuer || !this.authority) throw unavailable();
      const { kid } = validateAssertionHeader(
        parseAssertionJson(decodeCompactAssertion(token).headerJson),
      );
      const key = issuer.keys.find((k) => k.kid === kid);
      if (!key) throw unavailable();
      const verified = validateServiceAssertion(
        token,
        new Map([
          [
            issuer.issuer,
            {
              issuer: issuer.issuer,
              subject: issuer.subject,
              audience: receiver.audience,
              keys: new Map([[key.kid, key.publicKey]]),
            },
          ],
        ]),
      );
      if (verified.expiresAt - verified.issuedAt > 30) throw unavailable();
      const e = Object.freeze({
        issuer,
        receiver,
        key,
        assertionId: verified.jti,
        issuedAt: verified.issuedAt,
        expiresAt: verified.expiresAt,
      });
      this.current(e);
      const proof = Object.freeze({});
      this.invocations.set(proof, e);
      return proof;
    } catch (error) {
      return this.deny(error, 'VERIFY');
    }
  }
  // Server-only nonsecret projection from an existing opaque verified handle.
  // No key inventory, grant, session, credential or replay acknowledgement.
  describeInvocation(proof: Readonly<object>) {
    try {
      const e = this.invocations.get(proof);
      if (!e) throw unavailable();
      this.current(e);
      return Object.freeze({
        invocation: Object.freeze({
          issuer: e.issuer.issuer,
          jti: e.assertionId,
          issuedAt: e.issuedAt,
          expiresAt: e.expiresAt,
        }),
        registration: Object.freeze({
          id: e.receiver.id,
          version: e.receiver.version,
          issuer: e.issuer.issuer,
          subject: e.issuer.subject,
          audience: e.receiver.audience,
          authAudience: e.receiver.authAudience,
          callerScope: e.receiver.callerScope,
          restoreEpoch: e.receiver.restoreEpoch,
        }),
      });
    } catch (error) {
      return this.deny(error, 'VERIFY');
    }
  }
  // Internal settlement observation only: no grant, replay, credential, outcome
  // or recovery disclosure. Expiry cannot prove underlying work has settled.
  async awaitAuthorizationSettlement(proof: Readonly<object>): Promise<void> {
    if (!this.invocations.has(proof)) throw unavailable();
    await this.settlements.get(proof);
  }
  async authorize(
    proof: Readonly<object>,
    input: LearningOwnerTarget,
    outer?: AbortSignal,
  ): Promise<Readonly<object>> {
    let e: LearningInvocationEvidence, target: LearningOwnerTarget;
    try {
      const invocation = this.invocations.get(proof);
      if (
        !invocation ||
        this.attempted.has(proof) ||
        this.inFlight >= 2 ||
        outer?.aborted
      )
        throw unavailable();
      this.current(invocation);
      e = invocation;
      target = copyTarget(input);
      if (target.actions.some((a) => !e.receiver.permissions.includes(a)))
        throw new HttpException({ code: 'FORBIDDEN' }, 403);
      this.attempted.add(proof);
    } catch (error) {
      return this.deny(error, 'AUTHORIZE');
    }
    const abort = new AbortController(),
      signal = AbortSignal.any([abort.signal, ...(outer ? [outer] : [])]);
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    this.inFlight++;
    const work = (async () => {
      const g = await this.authority!.resolve(e, target, signal);
      signal.throwIfAborted();
      this.current(e);
      exact(g, [
        'grantIssuer',
        'grantIssuerVersion',
        'grantId',
        'grantVersion',
        'issuerId',
        'issuerVersion',
        'receiverId',
        'receiverVersion',
        'assertionId',
        'keyId',
        'target',
        'session',
        'expiresAtMs',
        'permissions',
        'resource',
      ]);
      exact(g.session, ['accountId', 'sessionId', 'expiresAtMs']);
      if (
        g.grantIssuer !== e.receiver.grantIssuer ||
        g.grantIssuerVersion !== e.receiver.grantIssuerVersion ||
        !uuid(g.grantId) ||
        !version(g.grantVersion) ||
        g.issuerId !== e.issuer.id ||
        g.issuerVersion !== e.issuer.version ||
        g.receiverId !== e.receiver.id ||
        g.receiverVersion !== e.receiver.version ||
        g.assertionId !== e.assertionId ||
        g.keyId !== e.key.kid ||
        !isDeepStrictEqual(g.target, target) ||
        !Number.isSafeInteger(g.expiresAtMs) ||
        !Number.isSafeInteger(g.session.expiresAtMs) ||
        ![g.session.accountId, g.session.sessionId].every(uuid) ||
        !Array.isArray(g.permissions) ||
        new Set(g.permissions).size !== g.permissions.length ||
        g.permissions.some(
          (a: LearningOwnerAction) => !e.receiver.permissions.includes(a),
        ) ||
        !['PRESENT', 'CONCEALED'].includes(g.resource)
      )
        throw unavailable();
      if (target.actions.some((a) => !g.permissions.includes(a)))
        throw new HttpException({ code: 'FORBIDDEN' }, 403);
      const grant = Object.freeze({
        ...g,
        target,
        permissions: Object.freeze([
          ...(g.permissions as readonly LearningOwnerAction[]),
        ]),
        session: Object.freeze({ ...g.session }),
      });
      const evidence = Object.freeze({ invocation: e, grant });
      for (const action of target.actions)
        this.check(evidence, action, 'AUTHORIZE');
      if (
        g.session.accountId !== target.learnerId ||
        g.session.sessionId !== target.sessionId ||
        g.resource === 'CONCEALED'
      )
        throw new HttpException({ code: 'NOT_FOUND' }, 404);
      signal.throwIfAborted();
      const result = Object.freeze({});
      this.authorizations.set(result, evidence);
      return result;
    })();
    this.settlements.set(
      proof,
      work.then(
        () => undefined,
        () => undefined,
      ),
    );
    void work.then(
      () => this.inFlight--,
      () => this.inFlight--,
    );
    try {
      return await new Promise<Readonly<object>>((resolve, reject) => {
        const stop = () => reject(unavailable());
        work.then(
          (v) => {
            signal.removeEventListener('abort', stop);
            resolve(v);
          },
          (error: unknown) => {
            signal.removeEventListener('abort', stop);
            reject(error instanceof Error ? error : unavailable());
          },
        );
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop, { once: true });
      });
    } catch (error) {
      return this.deny(error, 'AUTHORIZE');
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
  }
  private check(
    e: LearningOwnerEvidence,
    action: LearningOwnerAction,
    phase: 'AUTHORIZE' | 'DISCLOSE',
  ) {
    this.current(e.invocation);
    const now = Date.now();
    if (e.grant.session.expiresAtMs <= now)
      throw new HttpException({ code: 'SESSION_INVALID' }, 401);
    if (e.grant.expiresAtMs <= now) throw unavailable();
    if (
      !e.grant.permissions.includes(action) ||
      !e.grant.target.actions.includes(action)
    )
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    sync(() => this.authority!.requireCurrent(phase, e, action));
    this.current(e.invocation);
    if (e.grant.session.expiresAtMs <= Date.now())
      throw new HttpException({ code: 'SESSION_INVALID' }, 401);
    if (e.grant.expiresAtMs <= Date.now()) throw unavailable();
  }
  requireCurrent(proof: Readonly<object>, action: LearningOwnerAction): void {
    try {
      const e = this.authorizations.get(proof);
      if (!e) throw unavailable();
      this.check(e, action, 'DISCLOSE');
    } catch (error) {
      this.deny(error, 'CURRENT');
    }
  }
}
