import { randomUUID } from 'node:crypto';

export interface Clock { readonly bootId: string; monotonicMs(): number; wallMs(): number }
export class SystemClock implements Clock {
  readonly bootId = randomUUID();
  monotonicMs(): number { return Number(process.hrtime.bigint() / 1000000n); }
  wallMs(): number { return Date.now(); }
}
export type LocalPermit = Readonly<{ bootId: string; monotonicDeadline: number; wallDeadline: number }>;
// Real clock implementation. Independent authority issues/validates permits;
// this class cannot create authority, renew permits, or reconstruct old monotonic time.
export class ExecutionWindow {
  private readonly clock: Clock;
  private readonly phase: Readonly<{ remainingMs(): number }>;
  private readonly permit: LocalPermit;
  private readonly margin: number;
  private readonly end: number;
  private lastMonotonic: number;
  private lastWall: number;
  constructor(clock: Clock, phase: Readonly<{ remainingMs(): number }>, permit: LocalPermit, settlementMarginMs: number) {
    this.clock = clock; this.phase = phase; this.permit = Object.freeze({ ...permit }); this.margin = settlementMarginMs;
    this.lastMonotonic = clock.monotonicMs(); this.lastWall = clock.wallMs();
    if (permit.bootId !== clock.bootId || !Number.isSafeInteger(settlementMarginMs) || settlementMarginMs < 1 || settlementMarginMs >= 1000 ||
        !Number.isFinite(permit.monotonicDeadline) || !Number.isFinite(permit.wallDeadline) ||
        permit.monotonicDeadline - this.lastMonotonic > 1000 || permit.wallDeadline - this.lastWall > 1000) throw Error('Permit unavailable');
    const initial = this.compute(); if (initial <= 0) throw Error('Permit unavailable'); this.end = this.lastMonotonic + initial;
  }
  private compute(): number {
    const monotonic = this.clock.monotonicMs(), wall = this.clock.wallMs();
    if (!Number.isFinite(monotonic) || !Number.isFinite(wall) || monotonic < this.lastMonotonic || wall < this.lastWall || this.permit.bootId !== this.clock.bootId) throw Error('Clock/permit unavailable');
    this.lastMonotonic = monotonic; this.lastWall = wall;
    const remaining = Math.floor(Math.min(1500, this.phase.remainingMs(), this.permit.monotonicDeadline - monotonic - this.margin,
      this.permit.wallDeadline - wall - this.margin, this.end === undefined ? Infinity : this.end - monotonic));
    if (!Number.isFinite(remaining) || remaining <= 0) throw Error('Clock/permit unavailable'); return remaining;
  }
  remainingMs(): number { return this.compute(); }
}
