import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import {
  phase3NotificationAuth,
  type NotificationAdmissionPorts,
} from './phase3-composition';

describe('opt-in Notification host admission composition', () => {
  const env = {
    NODE_ENV: 'test',
    NOTIFICATION_ACCEPTING_COMPOSITION: 'true',
    NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
    NOTIFICATION_INTERNAL_API_ENABLED: 'true',
  };
  const ports = (): NotificationAdmissionPorts => ({
    admit() {
      return Promise.resolve({
        callerId: 'verified-auth',
        registrationRevision: '1',
        expiresAt: Date.now() + 30000,
      });
    },
    async current() {},
  });
  it('leaves normal admission denied and fails explicit accepting startup without ports or in production', async () => {
    const action = jest.fn();
    await expect(
      phase3NotificationAuth({}).execute(
        'Bearer fixture',
        'SUBMIT_PASSWORD_RESET',
        action,
      ),
    ).rejects.toThrow();
    expect(action).not.toHaveBeenCalled();
    expect(() => phase3NotificationAuth(env)).toThrow();
    expect(() =>
      phase3NotificationAuth({ ...env, NODE_ENV: 'production' }, ports()),
    ).toThrow();
    expect(() =>
      phase3NotificationAuth(
        { ...env, NOTIFICATION_ACCEPTING_COMPOSITION: 'yes' },
        ports(),
      ),
    ).toThrow();
  });
  it('admits once, uses verified caller scope and rechecks exact operation before mutation and disclosure', async () => {
    const p = ports(),
      admit = jest.spyOn(p, 'admit'),
      current = jest.spyOn(p, 'current');
    const action = jest.fn((caller: string) => caller);
    const auth = phase3NotificationAuth(env, p);
    expect(
      await auth.execute('Bearer fixture', 'SUBMIT_PASSWORD_RESET', action),
    ).toBe('verified-auth');
    expect(admit).toHaveBeenCalledTimes(1);
    expect(current).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledWith('verified-auth');
    expect(
      current.mock.calls.every((call) => call[1] === 'SUBMIT_PASSWORD_RESET'),
    ).toBe(true);
  });
  it('rejects invalid/replayed proof and missing action grant before domain execution', async () => {
    const action = jest.fn();
    const p = ports();
    p.admit = () => Promise.reject(new UnauthorizedException());
    await expect(
      phase3NotificationAuth(env, p).execute(
        'Bearer replay',
        'READ_NOTIFICATION',
        action,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    const fresh = ports();
    p.admit = fresh.admit.bind(fresh);
    p.current = () => Promise.reject(new ForbiddenException());
    await expect(
      phase3NotificationAuth(env, p).execute(
        'Bearer fixture',
        'CANCEL_NOTIFICATION',
        action,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(action).not.toHaveBeenCalled();
  });
  it('suppresses disclosure if registration changes after a saved action without replacing its identity', async () => {
    const p = ports();
    let checks = 0;
    p.current = () =>
      ++checks === 2
        ? Promise.reject(new ForbiddenException())
        : Promise.resolve();
    const saved = jest.fn(() => ({ requestId: 'original' }));
    await expect(
      phase3NotificationAuth(env, p).execute(
        'Bearer fixture',
        'SUBMIT_VERIFICATION',
        saved,
      ),
    ).rejects.toThrow();
    expect(saved).toHaveBeenCalledTimes(1);
  });
  it('times out unavailable proof lookup without executing the action', async () => {
    jest.useFakeTimers();
    try {
      const p = ports();
      p.admit = () => new Promise(() => {});
      const action = jest.fn();
      const work = phase3NotificationAuth(env, p).execute(
        'Bearer fixture',
        'READ_NOTIFICATION',
        action,
      );
      const rejection = expect(work).rejects.toThrow();
      await jest.advanceTimersByTimeAsync(2001);
      await rejection;
      expect(action).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
