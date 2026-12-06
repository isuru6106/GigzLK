import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface HoldPrincipal {
  readonly serviceId: string;
}

export type HoldAuthorizationStage =
  'admission' | 'operation-lock' | 'payment-lock' | 'mutation' | 'lookup';

// Request authentication/binding and live revocation coordination remain unimplemented.
// No service credential, header or operation ID is treated as permission here.
@Injectable()
export class PaymentHoldAuthority {
  admit(): Promise<HoldPrincipal> {
    return Promise.reject(
      new ServiceUnavailableException('HOLD_AUTHORITY_UNAVAILABLE'),
    );
  }

  check(
    _principal: HoldPrincipal,
    _stage: HoldAuthorizationStage,
    _binding: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    void _principal;
    void _stage;
    void _binding;
    return Promise.reject(
      new ServiceUnavailableException('HOLD_AUTHORITY_UNAVAILABLE'),
    );
  }

  disclose(_principal: HoldPrincipal, _result: unknown): Promise<void> {
    void _principal;
    void _result;
    return Promise.reject(
      new ServiceUnavailableException('HOLD_AUTHORITY_UNAVAILABLE'),
    );
  }
}
