import type { ListingTicketAuthority, ListingTicketScope, ListingJournalReference } from '../../../../../apps/marketplace/server/jobs/listing-lifecycle.ts';
import type { Clock } from './clock.ts';
import { listingCodec } from './listing-journal.ts';
// A signature/registration verifier must supply this LOCAL protected snapshot.
// No default issuer, provisioning, refresh, network lookup or runtime registration.
export interface ListingAuthoritySnapshot {
  issuer: string; worker: string; audience: 'JNP_LISTING'; action: 'CLOSE_LISTING';
  domain: 'MARKETPLACE_LISTING'; environment: string; restoreEpoch: string;
  operationKey: string; scopeHash: string; bootId: string;
  monotonicDeadline: number; wallDeadline: number; settlementMarginMs: number;
}
export class LocalListingTicketAuthority implements ListingTicketAuthority {
  readonly domainAttachmentReady = false;
  private readonly snapshot: ListingAuthoritySnapshot;
  private readonly clock: Clock;
  private readonly isCurrent: () => boolean;
  private readonly end: number;
  private lastMonotonic: number;
  private lastWall: number;
  constructor(clock: Clock, snapshot: ListingAuthoritySnapshot, isCurrent: () => boolean = () => false) {
    this.clock = clock; this.snapshot = Object.freeze({ ...snapshot }); this.isCurrent = isCurrent;
    this.lastMonotonic = clock.monotonicMs(); this.lastWall = clock.wallMs();
    if (snapshot.domain !== 'MARKETPLACE_LISTING' || snapshot.action !== 'CLOSE_LISTING' || snapshot.audience !== 'JNP_LISTING' ||
      !snapshot.issuer || !snapshot.worker || !snapshot.environment || !snapshot.restoreEpoch || snapshot.bootId !== clock.bootId ||
      !Number.isSafeInteger(snapshot.settlementMarginMs) || snapshot.settlementMarginMs < 1 || snapshot.settlementMarginMs >= 1000 ||
      !Number.isFinite(snapshot.monotonicDeadline) || !Number.isFinite(snapshot.wallDeadline) ||
      snapshot.monotonicDeadline - clock.monotonicMs() > 1000 || snapshot.wallDeadline - clock.wallMs() > 1000) throw Error('Listing authority unavailable');
    this.end = Math.min(snapshot.monotonicDeadline - snapshot.settlementMarginMs, clock.monotonicMs() + 1500);
  }
  assertCurrent(scope: ListingTicketScope, ref: ListingJournalReference): void {
    const c = listingCodec.copy(scope), s = this.snapshot;
    const now = this.clock.monotonicMs(), wall = this.clock.wallMs();
    if (!Number.isFinite(now) || !Number.isFinite(wall) || now < this.lastMonotonic || wall < this.lastWall) throw Error('Listing clock rollback');
    this.lastMonotonic = now; this.lastWall = wall;
    if (this.isCurrent() !== true || s.bootId !== this.clock.bootId || c.original.operationId !== s.operationKey || ref.operationKey !== s.operationKey ||
      listingCodec.scopeHash(c) !== s.scopeHash || ref.scopeHash !== s.scopeHash || !/^[a-f0-9-]{36}$/.test(ref.ticketId) ||
      this.clock.monotonicMs() >= this.end || this.clock.wallMs() >= s.wallDeadline - s.settlementMarginMs) throw Error('Listing authority expired or revoked');
  }
  remainingMs(scope: ListingTicketScope, ref: ListingJournalReference): number {
    this.assertCurrent(scope, ref);
    return Math.floor(Math.min(this.end - this.clock.monotonicMs(), this.snapshot.wallDeadline - this.snapshot.settlementMarginMs - this.clock.wallMs()));
  }
}
