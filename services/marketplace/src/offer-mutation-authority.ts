import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { MarketplacePrincipal } from './marketplace';
export type OfferAuthorization = Readonly<{
  principal: MarketplacePrincipal;
  operation: 'CREATE_OFFER' | 'ACCEPT_OFFER' | 'DECLINE_OFFER';
  resourceId: string;
  expectedRevision: number;
  phase: 'MUTATION' | 'DISCLOSURE';
}>;
// Local independently current permission/fence only. No network work under locks.
// Operation labels are internal stages, not new wire/service grants.
export interface OfferMutationAuthority {
  assertCurrent(context: OfferAuthorization): void;
}
export function offerAuthorization(
  authority: OfferMutationAuthority | undefined,
  context: OfferAuthorization,
): void {
  if (!authority) return; // Legacy internal domain callers; native runtime always installs a denying-or-reviewed adapter.
  let result: unknown;
  try {
    result = authority.assertCurrent(
      Object.freeze({
        ...context,
        principal: Object.freeze({ ...context.principal }),
      }),
    );
  } catch (error) {
    if (
      error instanceof HttpException &&
      [401, 403, 503].includes(error.getStatus())
    )
      throw error;
    throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
  }
  if (result !== undefined) {
    if (typeof (result as { then?: unknown })?.then === 'function')
      void Promise.resolve(result).catch(() => {});
    throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
  }
}
