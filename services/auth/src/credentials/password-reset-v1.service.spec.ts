import { PasswordResetV1Service } from './password-reset-v1.service';
import type { DatabaseService } from '../database.service';
describe('v1 reset authority boundary', () => {
  it('denies unconfigured authority before database or token issuance', async () => {
    const tx = jest.fn();
    const db = { client: { $transaction: tx } } as unknown as DatabaseService;
    await expect(
      new PasswordResetV1Service(db).issue({ accountId: 'claimed' }),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(tx).not.toHaveBeenCalled();
  });
  it('does not treat request-supplied actor or malformed binding as authority', async () => {
    const tx = jest.fn();
    const db = { client: { $transaction: tx } } as unknown as DatabaseService;
    const service = new PasswordResetV1Service(db, {
      resolve() {
        return Promise.resolve({
          accountId: 'claimed',
          callerIssuer: 'untrusted',
        });
      },
      async requireCurrent() {},
    });
    await expect(service.issue({})).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(tx).not.toHaveBeenCalled();
  });
});
