import type { OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type { PasswordResetRequestService } from '../credentials/password-reset-request.service';
import type { PasswordResetV1Service } from '../credentials/password-reset-v1.service';
import type { ResetNotificationClient } from '../credentials/reset-notification.client';
import type { Phase3Config } from './phase3-config';
export type ResetWork = Readonly<{ callerIssuer: string; operationId: string }>;
export interface Phase3ResetWorkerBindings {
  // Must include independently reviewed Notification receiver registration. This
  // readiness is not inferred from URL reachability, a browser proof or the flags.
  assertReady(): void;
  discover(): Promise<readonly ResetWork[]>;
  proof(action: 'CLAIM' | 'SETTLE', work: ResetWork): Promise<unknown>;
  // Independent ISSUE permission binds the exact request to this eligible account.
  issueProof(work: ResetWork, accountId: string): Promise<unknown>;
  eligibleAccount(work: ResetWork, email: string): Promise<string | null>;
}
export class Phase3ResetWorker implements OnModuleInit, OnModuleDestroy {
  private readonly bindings: Phase3ResetWorkerBindings;
  private readonly controller = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = true;
  private quarantined = false;
  constructor(
    private readonly config: Phase3Config,
    private readonly queue: Pick<
      PasswordResetRequestService,
      'claim' | 'settle'
    >,
    private readonly issuer: Pick<PasswordResetV1Service, 'policy' | 'issue'>,
    private readonly notifications: Pick<
      ResetNotificationClient,
      'submit' | 'lookup' | 'cancel'
    >,
    bindings: Phase3ResetWorkerBindings,
  ) {
    this.bindings = Object.freeze({
      assertReady: bindings.assertReady.bind(bindings),
      discover: bindings.discover.bind(bindings),
      proof: bindings.proof.bind(bindings),
      issueProof: bindings.issueProof.bind(bindings),
      eligibleAccount: bindings.eligibleAccount.bind(bindings),
    });
  }
  state() {
    return Object.freeze({
      inFlight: this.running !== undefined,
      quarantined: this.quarantined,
      stopped: this.stopped,
    });
  }
  private ready(reconciliation = false) {
    if (
      !this.config.enabled ||
      !this.config.workerEnabled ||
      !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      this.config.origin !== 'https://localhost:18444' ||
      !this.config.resetPath ||
      this.issuer.policy !== 'PASSWORD_RESET_V1' ||
      this.controller.signal.aborted ||
      (!reconciliation && this.quarantined)
    )
      throw admissionUnavailable();
    const v: unknown = this.bindings.assertReady();
    if (v !== undefined) {
      if (typeof (v as { then?: unknown })?.then === 'function')
        void Promise.resolve(v).catch(() => {});
      throw admissionUnavailable();
    }
  }
  onModuleInit() {
    if (!this.config.workerEnabled) return;
    this.ready();
    this.stopped = false;
    this.schedule();
  }
  private schedule() {
    if (this.stopped || this.quarantined) return;
    this.timer = setTimeout(() => {
      void Promise.resolve()
        .then(() => this.tick())
        .catch(() => {
          this.quarantined = true;
        })
        .finally(() => this.schedule());
    }, this.config.pollMs);
  }
  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.controller.abort();
    await this.running;
  }
  tick(): Promise<void> {
    if (this.running) return this.running;
    this.ready();
    const work = this.run();
    this.running = work;
    void work
      .finally(() => {
        if (this.running === work) this.running = undefined;
      })
      .catch(() => {});
    return work;
  }
  private async settle(work: ResetWork, state: 'DONE' | 'UNCERTAIN') {
    const proof = await this.bindings.proof('SETTLE', work);
    await this.queue.settle(proof, work.operationId, state);
  }
  private async run() {
    let current: ResetWork | undefined;
    try {
      const list = await this.bindings.discover();
      this.ready();
      if (list.length > 1) throw Error('Bounded reset discovery required');
      if (!list[0]) return;
      current = Object.freeze({ ...list[0] });
      const claimProof = await this.bindings.proof('CLAIM', current);
      this.ready();
      const record = await this.queue.claim(claimProof, current.operationId);
      this.ready();
      if (!record) return;
      if (record.operationId !== current.operationId)
        throw Error('Reset work mismatch');
      const account = await this.bindings.eligibleAccount(
        current,
        record.email,
      );
      this.ready();
      if (!account) {
        await this.settle(current, 'DONE');
        return;
      }
      const issueProof = await this.bindings.issueProof(current, account);
      this.ready();
      // Single attempt only. A lost issuer response never triggers another issue.
      const issued = await this.issuer.issue(issueProof);
      this.ready();
      const link = new URL(this.config.resetPath!, this.config.origin);
      link.hash = issued.token;
      await this.notifications.submit({
        requestId: current.operationId,
        recipientEmail: record.email,
        resetUrl: link.href,
        expiresAt: issued.expiresAt.toISOString(),
        templateId: 'password-reset-v1',
      });
      this.ready();
      // DONE confirms Notification custody acknowledgement, never SMTP/browser receipt.
      await this.settle(current, 'DONE');
    } catch {
      this.quarantined = true;
      if (current) {
        try {
          await this.settle(current, 'UNCERTAIN');
        } catch {
          /* Original PROCESSING/PENDING evidence retained; no replacement. */
        }
      }
    }
  }
  async lookup(work: ResetWork) {
    this.ready(true);
    const original = Object.freeze({ ...work });
    const result = await this.notifications.lookup(original.operationId);
    this.ready(true);
    return result;
  }
  async cancel(work: ResetWork, notificationId: string) {
    this.ready(true);
    const original = Object.freeze({ ...work });
    const result = await this.notifications.cancel(
      original.operationId,
      notificationId,
    );
    this.ready(true);
    return result;
  }
}
