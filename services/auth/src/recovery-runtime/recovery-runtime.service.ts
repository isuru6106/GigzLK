import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { AssertionReplayService } from '../service-auth/assertion-replay.service';
import { buildTrustedAssertionIssuers } from '../service-auth/assertion-trusted-issuers';
import { validateServiceAssertion } from '../service-auth/assertion-validator';
import { validateAssertionTiming } from '../service-auth/assertion-timing';
import { extractServiceAssertion } from '../service-auth/assertion-bearer';
import { AuthAdmissionCancellationService } from '../sessions/auth-admission-cancellation.service';
import {
  AuthAdmissionFenceService,
  type AdmissionFenceGrantEvidence,
} from '../sessions/auth-admission-fence.service';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import { RecoveryRuntimeConfig } from './recovery-config';
import { RecoveryDeadline } from './recovery-deadline';
import {
  boundedRecoveryTransaction,
  RecoveryGrantStore,
  RecoveryRestoreAuthority,
} from './recovery-store';
import { parseRecoveryCancel, RECOVERY_CANCEL_PATH } from './recovery-wire';

function deadline<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(admissionUnavailable()), Math.max(0, ms));
  });
  return Promise.race([task, timeout]).finally(() => clearTimeout(timer));
}
@Injectable()
export class RecoveryRuntimeService {
  private inFlight = 0;
  private readonly trustedIssuers: ReturnType<
    typeof buildTrustedAssertionIssuers
  >;
  constructor(
    private readonly database: DatabaseService,
    private readonly replay: AssertionReplayService,
    private readonly settings: RecoveryRuntimeConfig,
    private readonly grants: RecoveryGrantStore,
    private readonly restore: RecoveryRestoreAuthority,
  ) {
    this.trustedIssuers = settings.value
      ? buildTrustedAssertionIssuers(settings.value.registrations)
      : new Map();
  }

  async readiness() {
    const c = this.settings.value;
    if (!c) throw admissionUnavailable();
    this.restore.assertCurrent(c.restoreEpoch);
    await boundedRecoveryTransaction(this.database, c, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "AuthRecoveryWorkerGrant" LIMIT 0`;
      await tx.$queryRaw`SELECT "namespaceId" FROM "AuthAdmissionCancellationFence" LIMIT 0`;
      const migrations = await tx.$queryRaw<
        { n: number }[]
      >`SELECT count(*)::integer AS n FROM "_prisma_migrations"
        WHERE migration_name IN ('20261207_admission_cancellation_fence','20261207_recovery_worker_grant') AND finished_at IS NOT NULL AND rolled_back_at IS NULL`;
      const controls = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' AND enabled=true`;
      const triggers = await tx.$queryRaw<
        { n: number }[]
      >`SELECT count(*)::integer AS n FROM pg_trigger WHERE tgrelid='"AuthAdmissionReservation"'::regclass
        AND tgname='auth_admission_reservation_fenced' AND tgenabled IN ('O','A')
        AND current_setting('session_replication_role')='origin'`;
      if (
        migrations[0]?.n !== 2 ||
        controls.length !== 1 ||
        triggers[0]?.n !== 1
      )
        throw admissionUnavailable();
    });
    return { status: 'READY', integration: 'ADMISSION_CANCELLATION' } as const;
  }

  async execute(
    method: string,
    target: string,
    headers: readonly string[],
    body: Buffer,
  ) {
    if (method !== 'POST' || target !== RECOVERY_CANCEL_PATH)
      throw new NotFoundException({ code: 'NOT_FOUND' });
    const c = this.settings.value;
    if (!c) throw admissionUnavailable();
    this.restore.assertCurrent(c.restoreEpoch); // Always denies in production wiring.
    if (this.inFlight >= c.budgets.maxInFlight)
      throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
    const budget = new RecoveryDeadline(c.budgets.overallMs);
    const assertCurrent = () => {
      budget.assertCurrent();
      this.restore.assertCurrent(c.restoreEpoch);
    };
    this.inFlight++;
    let pendingReplay: Promise<void> | undefined;
    const work = (async () => {
      const request = parseRecoveryCancel(body, c.budgets.bodyBytes);
      const token = extractServiceAssertion([...headers]);
      const admitted = validateServiceAssertion(token, this.trustedIssuers);
      const registration = c.registrations.find(
        (row) => row.issuer === admitted.issuer,
      )!;
      assertCurrent();
      pendingReplay = this.replay.consume(
        admitted.issuer,
        admitted.jti,
        new Date(admitted.expiresAt * 1000),
      );
      await deadline(pendingReplay, Math.min(2000, budget.remainingMs()));
      validateAssertionTiming(admitted.issuedAt, admitted.expiresAt);
      assertCurrent();
      const row = await this.grants.read(request.grantId, c, budget);
      assertCurrent();
      if (
        !row ||
        row.workerIssuer !== registration.issuer ||
        row.workerSubject !== registration.subject ||
        row.serviceAudience !== registration.audience ||
        row.grantIssuer !== registration.grantIssuer ||
        row.version !== request.grantVersion
      )
        throw new ForbiddenException({ code: 'RECOVERY_ACCESS_DENIED' });
      const evidence: AdmissionFenceGrantEvidence = Object.freeze({
        workerIssuer: row.workerIssuer,
        workerSubject: row.workerSubject,
        serviceAudience: row.serviceAudience,
        grantIssuer: row.grantIssuer,
        grantId: row.id,
        grantVersion: row.version,
        action: 'CANCEL_LOGIN',
        issuedAtMs: row.issuedAt.getTime(),
        expiresAtMs: row.expiresAt.getTime(),
      });
      const bounded = {
        client: {
          $transaction: <T>(
            run: Parameters<typeof boundedRecoveryTransaction<T>>[2],
          ) => boundedRecoveryTransaction(this.database, c, run, budget),
        },
      } as DatabaseService;
      const authority = {
        resolve: () =>
          Promise.resolve({ binding: request.reference, grant: evidence }),
        requireCancellation: async (
          binding: typeof request.reference,
          grant: AdmissionFenceGrantEvidence,
          tx: Parameters<RecoveryGrantStore['requireCurrent']>[3],
        ) => {
          assertCurrent();
          validateAssertionTiming(admitted.issuedAt, admitted.expiresAt);
          await this.grants.requireCurrent(binding, grant, c, tx);
          assertCurrent();
        },
      };
      const result = await new AuthAdmissionFenceService(
        new AuthAdmissionCancellationService(bounded),
        authority,
        { global: c.budgets.fenceGlobal, perCaller: c.budgets.fencePerCaller },
      ).cancel(Object.freeze({}));
      assertCurrent(); // Late confirmed writes remain uncertain to this caller.
      return result;
    })();
    // Client-facing replay timeout must not free its still-running DB work.
    // Keep slot release separate from the response so the 2s replay deadline
    // still returns promptly. Both settlement paths release exactly once.
    const release = () => {
      void (pendingReplay ?? Promise.resolve()).then(
        () => {
          this.inFlight--;
        },
        () => {
          this.inFlight--;
        },
      );
    };
    void work.then(release, release);
    // Timeout does not claim rollback. The slot remains held until underlying
    // work settles; late outcomes cannot trigger a replacement or auto-retry.
    return deadline(work, budget.remainingMs());
  }
}
