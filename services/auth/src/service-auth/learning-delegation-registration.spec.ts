import { HttpException } from '@nestjs/common';
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import {
  LearningDelegationRegistry,
  type LearningIssuerRecord,
  type LearningReceiverRecord,
  type LearningOwnerRegistrationAuthority,
  type LearningOwnerTarget,
  type LearningOwnerGrant,
  type LearningRegistrationAudit,
} from './learning-delegation-registration';

describe('Learning owner delegation registration (unmounted)', () => {
  const old = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const next = generateKeyPairSync('rsa', { modulusLength: 2048 });
  function fixture() {
    const now = Date.now(),
      caller = 'urn:gigzlk:local:bff:marketplace';
    const issuer: LearningIssuerRecord = {
      id: 'fixture-bff-issuer',
      version: 1,
      state: 'APPROVED',
      issuer: caller,
      subject: caller,
      notBeforeMs: now - 1000,
      expiresAtMs: now + 60000,
      keys: [
        {
          kid: 'old',
          publicKey: old.publicKey,
          state: 'ACTIVE',
          notBeforeMs: now - 1000,
          expiresAtMs: now + 60000,
        },
        {
          kid: 'next',
          publicKey: next.publicKey,
          state: 'ACTIVE',
          notBeforeMs: now - 1000,
          expiresAtMs: now + 60000,
        },
      ],
    };
    const receiver: LearningReceiverRecord = {
      id: 'fixture-learning-receiver',
      version: 1,
      state: 'APPROVED',
      issuerId: issuer.id,
      issuerVersion: 1,
      grantIssuer: 'fixture-native-owner',
      grantIssuerVersion: 1,
      receiverIssuer: 'urn:gigzlk:local:service:learning',
      receiverSubject: 'urn:gigzlk:local:service:learning',
      audience: 'urn:gigzlk:local:learning',
      authAudience: 'urn:gigzlk:local:auth',
      callerScope: 'marketplace-learning-read-v1',
      restoreEpoch: randomUUID(),
      notBeforeMs: now - 1000,
      expiresAtMs: now + 60000,
      permissions: ['READ', 'READ_PROGRESS', 'DISCLOSE'],
    };
    const courseId = randomUUID(),
      target: LearningOwnerTarget = {
        method: 'GET',
        path: '/api/v1/learning/courses/' + courseId,
        courseId,
        learnerId: randomUUID(),
        sessionId: randomUUID(),
        actions: ['READ', 'DISCLOSE'],
      };
    const events: LearningRegistrationAudit[] = [],
      retired = new Set<string>(),
      revoked = new Set<string>();
    let restore = true,
      session = true,
      disclosure = true,
      hold: (() => Promise<void>) | undefined;
    let mutate: ((g: LearningOwnerGrant) => LearningOwnerGrant) | undefined;
    const authority: LearningOwnerRegistrationAuthority = {
      assertRegistryCurrent(e) {
        if (!restore || retired.has(e.key.kid))
          throw Error('PRIVATE_REGISTRY_OR_RESTORE');
      },
      async resolve(e, t, signal) {
        if (hold) await hold();
        signal.throwIfAborted();
        const grant: LearningOwnerGrant = {
          grantIssuer: 'fixture-native-owner',
          grantIssuerVersion: 1,
          grantId: randomUUID(),
          grantVersion: 1,
          issuerId: e.issuer.id,
          issuerVersion: e.issuer.version,
          receiverId: e.receiver.id,
          receiverVersion: e.receiver.version,
          assertionId: e.assertionId,
          keyId: e.key.kid,
          target: t,
          session: {
            accountId: t.learnerId,
            sessionId: t.sessionId,
            expiresAtMs: Date.now() + 30000,
          },
          expiresAtMs: Date.now() + 10000,
          permissions: [...t.actions],
          resource: 'PRESENT',
        };
        return mutate ? mutate(grant) : grant;
      },
      requireCurrent(_phase, e, action) {
        expect(Object.isFrozen(e)).toBe(true);
        expect(Object.isFrozen(e.grant.target.actions)).toBe(true);
        if (
          revoked.has(e.grant.grantId) ||
          (!disclosure && action === 'DISCLOSE')
        )
          throw new HttpException(
            { code: 'FORBIDDEN', privateData: 'secret' },
            403,
          );
        if (!session) throw new HttpException({ code: 'SESSION_INVALID' }, 401);
      },
    };
    const token = (kid = 'old', changes: Record<string, unknown> = {}) => {
      const sec = Math.floor(Date.now() / 1000),
        encode = (v: object) =>
          Buffer.from(JSON.stringify(v)).toString('base64url');
      const text =
        encode({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid }) +
        '.' +
        encode({
          iss: caller,
          sub: caller,
          aud: receiver.audience,
          iat: sec,
          exp: sec + 30,
          jti: randomBytes(16).toString('hex'),
          ...changes,
        });
      return (
        text +
        '.' +
        sign(
          'sha256',
          Buffer.from(text),
          kid === 'next' ? next.privateKey : old.privateKey,
        ).toString('base64url')
      );
    };
    const make = (i = issuer, r = receiver, timeout = 3000) =>
      new LearningDelegationRegistry(
        [i],
        [r],
        authority,
        (e) => {
          events.push(e);
        },
        timeout,
      );
    return {
      issuer,
      receiver,
      target,
      authority,
      events,
      retired,
      revoked,
      token,
      make,
      set restore(v: boolean) {
        restore = v;
      },
      set session(v: boolean) {
        session = v;
      },
      set disclosure(v: boolean) {
        disclosure = v;
      },
      set hold(v: (() => Promise<void>) | undefined) {
        hold = v;
      },
      set mutate(
        v: ((g: LearningOwnerGrant) => LearningOwnerGrant) | undefined,
      ) {
        mutate = v;
      },
    };
  }
  const status = (error: unknown) =>
    error instanceof HttpException ? error.getStatus() : 0;
  it('default-empty configuration and absent current-authority provider deny', () => {
    const f = fixture();
    expect(() =>
      new LearningDelegationRegistry().verifyInvocation(
        f.token(),
        f.receiver.id,
      ),
    ).toThrow();
    expect(() =>
      new LearningDelegationRegistry([f.issuer], [f.receiver]).verifyInvocation(
        f.token(),
        f.receiver.id,
      ),
    ).toThrow();
  });
  it('describes only an existing verified proof with nonsecret registration metadata and current key checks', () => {
    const f = fixture(),
      registry = f.make(),
      proof = registry.verifyInvocation(f.token(), f.receiver.id);
    const d = registry.describeInvocation(proof);
    expect(Object.keys(d).sort()).toEqual(['invocation', 'registration']);
    expect(d.registration).toEqual({
      id: f.receiver.id,
      version: f.receiver.version,
      issuer: f.issuer.issuer,
      subject: f.issuer.subject,
      audience: f.receiver.audience,
      authAudience: f.receiver.authAudience,
      callerScope: f.receiver.callerScope,
      restoreEpoch: f.receiver.restoreEpoch,
    });
    expect(Object.isFrozen(d.registration)).toBe(true);
    expect(() => registry.describeInvocation({ ...proof })).toThrow();
    expect(() => f.make().describeInvocation(proof)).toThrow();
    f.retired.add('old');
    expect(() => registry.describeInvocation(proof)).toThrow();
  });
  it('observes actual owner settlement after caller timeout without granting new authority', async () => {
    const f = fixture(),
      r = f.make(f.issuer, f.receiver, 20);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.hold = () => gate;
    const proof = r.verifyInvocation(f.token(), f.receiver.id);
    await expect(r.authorize(proof, f.target)).rejects.toMatchObject({
      status: 503,
    });
    let settled = false;
    const observed = r.awaitAuthorizationSettlement(proof).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    release();
    await observed;
    expect(settled).toBe(true);
    await expect(
      r.awaitAuthorizationSettlement({ ...proof }),
    ).rejects.toMatchObject({ status: 503 });
  });
  it.each(['PENDING', 'REVOKED'] as const)(
    'denies unapproved issuer and receiver state %s',
    (state) => {
      const f = fixture();
      expect(() =>
        f
          .make({ ...f.issuer, state })
          .verifyInvocation(f.token(), f.receiver.id),
      ).toThrow();
      expect(() =>
        f
          .make(f.issuer, { ...f.receiver, state })
          .verifyInvocation(f.token(), f.receiver.id),
      ).toThrow();
    },
  );
  it('rejects unknown receiver, foreign service audience/subject, forged signature and long assertion lifetime', () => {
    const f = fixture(),
      registry = f.make();
    expect(() =>
      registry.verifyInvocation(f.token(), 'unregistered'),
    ).toThrow();
    for (const change of [
      { aud: f.receiver.authAudience },
      { sub: 'browser' },
      { exp: Math.floor(Date.now() / 1000) + 60 },
      { iat: Math.floor(Date.now() / 1000) + 2 },
      { exp: Math.floor(Date.now() / 1000) - 1 },
    ]) {
      try {
        registry.verifyInvocation(f.token('old', change), f.receiver.id);
        throw Error('accepted');
      } catch (error) {
        expect(status(error)).toBe(503);
      }
    }
    expect(() =>
      registry.verifyInvocation(
        f.token().slice(0, -8) + 'AAAAAAAA',
        f.receiver.id,
      ),
    ).toThrow();
  });
  it('accepts only exact read target and opaque per-instance authorization proof, not profile/session metadata alone', async () => {
    const f = fixture(),
      registry = f.make(),
      invocation = registry.verifyInvocation(f.token(), f.receiver.id);
    const proof = await registry.authorize(invocation, f.target);
    registry.requireCurrent(proof, 'READ');
    registry.requireCurrent(proof, 'DISCLOSE');
    expect(() => registry.requireCurrent({ ...proof }, 'READ')).toThrow();
    expect(() => f.make().requireCurrent(proof, 'READ')).toThrow();
    await expect(registry.authorize(invocation, f.target)).rejects.toThrow();
    await expect(
      registry.authorize({ role: 'WORKER' }, f.target),
    ).rejects.toThrow();
    const nextInvocation = registry.verifyInvocation(f.token(), f.receiver.id);
    await expect(
      registry.authorize(nextInvocation, {
        ...f.target,
        path: f.target.path + '?learner=other',
      }),
    ).rejects.toThrow();
  });
  it('keeps current eligibility, resource concealment and coarse permissions independent', async () => {
    const f = fixture();
    let registry = f.make(f.issuer, { ...f.receiver, permissions: ['READ'] });
    await expect(
      registry.authorize(
        registry.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
    ).rejects.toMatchObject({ status: 403 });
    f.mutate = (g) => ({ ...g, resource: 'CONCEALED' });
    registry = f.make();
    await expect(
      registry.authorize(
        registry.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
    ).rejects.toMatchObject({ status: 404 });
    f.mutate = (g) => ({
      ...g,
      session: { ...g.session, accountId: randomUUID() },
    });
    await expect(
      registry.authorize(
        registry.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
    ).rejects.toMatchObject({ status: 404 });
    f.mutate = (g) => ({ ...g, permissions: ['READ'] });
    await expect(
      registry.authorize(
        registry.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('allows progress only with exact read-progress/disclose action pair and denies unrelated scopes', async () => {
    const f = fixture(),
      r = f.make(),
      t = {
        ...f.target,
        path: f.target.path + '/progress',
        actions: ['READ_PROGRESS', 'DISCLOSE'] as const,
      };
    const proof = await r.authorize(
      r.verifyInvocation(f.token(), f.receiver.id),
      t,
    );
    r.requireCurrent(proof, 'READ_PROGRESS');
    expect(() => r.requireCurrent(proof, 'READ')).toThrow();
    expect(() =>
      f.make(f.issuer, { ...f.receiver, audience: f.receiver.authAudience }),
    ).toThrow();
    expect(() =>
      f.make(f.issuer, { ...f.receiver, callerScope: '*' }),
    ).toThrow();
    expect(() =>
      f.make(f.issuer, {
        ...f.receiver,
        permissions: ['READ_ASSIGNMENT_MEMBERSHIP' as 'READ'],
      }),
    ).toThrow();
  });
  it('key overlap, current retirement and expired/not-yet-valid keys fail closed without hot-reload assumptions', async () => {
    const f = fixture(),
      registry = f.make();
    expect(
      registry.verifyInvocation(f.token('next'), f.receiver.id),
    ).toBeDefined();
    const admitted = registry.verifyInvocation(f.token(), f.receiver.id);
    f.retired.add('old');
    await expect(registry.authorize(admitted, f.target)).rejects.toMatchObject({
      status: 503,
    });
    expect(() => registry.verifyInvocation(f.token(), f.receiver.id)).toThrow();
    for (const change of [
      { state: 'RETIRED' as const },
      { state: 'PENDING' as const },
      { expiresAtMs: Date.now() - 1 },
      { notBeforeMs: Date.now() + 5000 },
    ]) {
      const issuer = {
        ...f.issuer,
        keys: f.issuer.keys.map((k) =>
          k.kid === 'next' ? { ...k, ...change } : k,
        ),
      };
      expect(() =>
        f.make(issuer).verifyInvocation(f.token('next'), f.receiver.id),
      ).toThrow();
    }
    const rotated = f.make({ ...f.issuer, keys: [f.issuer.keys[1]] });
    expect(() => rotated.verifyInvocation(f.token(), f.receiver.id)).toThrow();
    expect(() =>
      registry.verifyInvocation(
        f.token('next', { iat: Math.floor(Date.now() / 1000) - 5 }),
        f.receiver.id,
      ),
    ).toThrow();
    expect(() =>
      f.make({
        ...f.issuer,
        keys: [f.issuer.keys[0], { ...f.issuer.keys[0], kid: 'relabelled' }],
      }),
    ).toThrow();
  });
  it('current session, registration/restore and disclosure revocation are rechecked after asynchronous owner lookup', async () => {
    for (const mode of ['session', 'restore', 'disclosure'] as const) {
      const f = fixture(),
        r = f.make();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      f.hold = () => gate;
      const result = r.authorize(
        r.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      );
      f[mode] = false;
      release();
      await expect(result).rejects.toMatchObject({
        status: mode === 'session' ? 401 : mode === 'disclosure' ? 403 : 503,
      });
    }
  });
  it('two grant identities stay independently revocable under one shared registry', async () => {
    const f = fixture(),
      r = f.make(),
      ids: string[] = [];
    f.mutate = (g) => {
      ids.push(g.grantId);
      return g;
    };
    const a = await r.authorize(
        r.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
      b = await r.authorize(
        r.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      );
    f.revoked.add(ids[0]);
    expect(() => r.requireCurrent(a, 'DISCLOSE')).toThrow();
    expect(() => r.requireCurrent(b, 'DISCLOSE')).not.toThrow();
  });
  it('malformed association/identity/extra fields and async local checks cannot authorize', async () => {
    const f = fixture(),
      r = f.make();
    for (const change of [
      { grantIssuer: 'unregistered-issuer' },
      { grantIssuerVersion: 2 },
      { issuerVersion: 2 },
      { keyId: 'other-key' },
    ]) {
      f.mutate = (g) => ({ ...g, ...change });
      await expect(
        r.authorize(r.verifyInvocation(f.token(), f.receiver.id), f.target),
      ).rejects.toMatchObject({ status: 503 });
    }
    f.mutate = (g) => ({ ...g, receiverVersion: 2 });
    await expect(
      r.authorize(r.verifyInvocation(f.token(), f.receiver.id), f.target),
    ).rejects.toMatchObject({ status: 503 });
    f.mutate = (g) => ({ ...g, mfa: true });
    await expect(
      r.authorize(r.verifyInvocation(f.token(), f.receiver.id), f.target),
    ).rejects.toMatchObject({ status: 503 });
    f.authority.assertRegistryCurrent = () =>
      Promise.resolve() as unknown as void;
    expect(() => r.verifyInvocation(f.token(), f.receiver.id)).toThrow();
  });
  it('fixed audit codes contain no token/secret/PII, service-auth failures never become user 401', async () => {
    const f = fixture(),
      r = f.make();
    f.authority.resolve = () =>
      Promise.reject(
        new HttpException(
          { code: 'SERVICE_AUTH_INVALID', password: 'SECRET' },
          401,
        ),
      );
    await expect(
      r.authorize(r.verifyInvocation(f.token(), f.receiver.id), f.target),
    ).rejects.toMatchObject({ status: 503 });
    expect(f.events).toEqual([
      { phase: 'AUTHORIZE', result: 'DENIED', code: 'AUTH_UNAVAILABLE' },
    ]);
    expect(JSON.stringify(f.events)).not.toContain('SECRET');
    f.authority.assertRegistryCurrent = () => {
      throw new HttpException({ code: 'SESSION_INVALID' }, 401);
    };
    try {
      r.verifyInvocation(f.token(), f.receiver.id);
      throw Error('unexpected acceptance');
    } catch (error) {
      expect(status(error)).toBe(503);
    }
    f.authority.assertRegistryCurrent = () => {};
    const asyncAudit = new LearningDelegationRegistry(
      [f.issuer],
      [f.receiver],
      f.authority,
      () => Promise.reject(Error('PRIVATE_AUDIT_FAILURE')) as unknown as void,
    );
    await expect(
      asyncAudit.authorize(
        asyncAudit.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
    ).rejects.toMatchObject({ status: 503 });
  });
  it('deadline returns promptly while retaining both slots until withheld owner operations settle', async () => {
    const f = fixture(),
      r = f.make(f.issuer, f.receiver, 25);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.hold = () => gate;
    const first = r.authorize(
        r.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      ),
      second = r.authorize(
        r.verifyInvocation(f.token(), f.receiver.id),
        f.target,
      );
    const start = performance.now();
    await expect(first).rejects.toMatchObject({ status: 503 });
    await expect(second).rejects.toMatchObject({ status: 503 });
    expect(performance.now() - start).toBeLessThan(500);
    await expect(
      r.authorize(r.verifyInvocation(f.token(), f.receiver.id), f.target),
    ).rejects.toMatchObject({ status: 503 });
    release();
    await new Promise((resolve) => setImmediate(resolve));
    f.hold = undefined;
    await expect(
      r.authorize(r.verifyInvocation(f.token(), f.receiver.id), f.target),
    ).resolves.toBeDefined();
  });
});
