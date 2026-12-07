// Internal candidate contract only. These identifiers carry no authority and
// are not browser inputs. No published BFF implementation or live wire approval.
export type MarketplaceLoginBinding = Readonly<{
  callerIssuer: string;
  audience: 'MARKETPLACE';
  contextBinding: string;
  attemptId: string;
}>;

export type MarketplaceLoginAction = 'READ_LOGIN_OUTCOME' | 'CANCEL_LOGIN';

// Initial confirmed access-only issuance, not a replayable recovery response.
// Dates are internal values; no browser/wire serialization is approved here.
export type MarketplaceLoginAccessResult = Readonly<{
  sessionId: string;
  audience: 'marketplace';
  sessionExpiresAt: Date;
  accessToken: string;
  accessExpiresAt: Date;
}>;

export type MarketplaceLoginOutcome = Readonly<{
  attemptId: string;
  attemptState: 'ADMITTED' | 'COMMITTED' | 'CANCELLED' | 'REJECTED' | 'EXPIRED';
  session: Readonly<{
    sessionId: string;
    expiresAt: Date;
    validity: 'VALID' | 'INVALID';
  }> | null;
}>;

export type MarketplaceLoginLogoutResult = Readonly<{
  attemptId: string;
  status: 'AUTH_ATTEMPT_CANCELLED';
  // Confirms Auth cancellation/revocation only. Never BFF disabling, credential
  // deletion, cookie delivery or browser receipt. No logout-all scope is implied.
}>;
