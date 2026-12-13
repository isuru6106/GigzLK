import { HttpException, ServiceUnavailableException } from '@nestjs/common';
export type AcceptanceCheck = Readonly<{
  offerId: string;
  offerRevision: number;
  snapshotDigest: string;
  phase: 'MUTATION' | 'DISCLOSURE';
}>;
// Internal synchronous fence only, not a service proof or a reviewed HTTP grant.
// The host must bind it to independently admitted, immutable caller evidence.
export interface ContractAcceptanceAuthority {
  assertCurrent(context: AcceptanceCheck): void;
}
export function checkAcceptance(
  authority: ContractAcceptanceAuthority,
  context: AcceptanceCheck,
): void {
  try {
    const result: unknown = authority.assertCurrent(
      Object.freeze({ ...context }),
    );
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function')
        void Promise.resolve(result).catch(() => {});
      throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE' });
    }
  } catch (error) {
    if (
      error instanceof HttpException &&
      [401, 403, 503].includes(error.getStatus())
    )
      throw error;
    throw new ServiceUnavailableException({ code: 'CONTRACT_UNAVAILABLE' });
  }
}
