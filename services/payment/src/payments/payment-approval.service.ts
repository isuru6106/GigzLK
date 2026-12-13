import { HttpException } from '@nestjs/common';
import { exactEvidence, sameEvidence } from './completion-evidence';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PaymentAssignmentClient,
  PaymentCompletionClient,
  PaymentSessionClient,
} from './payment-access.clients';
import {
  ApprovalConflictError,
  PaymentApprovalRepository,
} from './payment-approval.repository';
import { PaymentRepository } from './payment.repository';

@Injectable()
export class PaymentApprovalService {
  constructor(
    private readonly sessions: PaymentSessionClient,
    private readonly assignments: PaymentAssignmentClient,
    private readonly completion: PaymentCompletionClient,
    private readonly repository: PaymentRepository,
    private readonly approvals: PaymentApprovalRepository,
  ) {}

  async approve(
    paymentId: string,
    accessToken: string,
    idempotencyKey: string,
  ) {
    const { accountId: admittedAccountId } =
      await this.sessions.checkSession(accessToken);

    const payment = await this.repository.findById(paymentId).catch(() => {
      throw this.unavailable();
    });

    if (!payment) {
      throw this.notFound();
    }

    const allowed = await this.assignments.canApprovePayment(
      admittedAccountId,
      payment.assignmentId,
    );

    if (allowed !== true) {
      throw this.notFound();
    }

    const completed = await this.completion.lookupEvidence(
      payment.assignmentId,
    );

    if (!completed) {
      throw new ConflictException({
        code: 'PAYMENT_STATE_CONFLICT',
        message: 'Payment state does not permit this operation',
      });
    }

    const evidence = exactEvidence(completed, payment.assignmentId);
    if (
      evidence.approvedBy !== admittedAccountId ||
      (await this.assignments.authorizeCompletion(
        admittedAccountId,
        evidence,
      )) !== true
    )
      throw this.notFound();
    try {
      const result = await this.approvals.approve(
        paymentId,
        admittedAccountId,
        idempotencyKey,
        payment.version,
        async (locked) => {
          const current = await this.sessions.checkSession(accessToken);
          if (
            current.accountId !== admittedAccountId ||
            locked.assignmentId !== payment.assignmentId ||
            (await this.assignments.canApprovePayment(
              admittedAccountId,
              locked.assignmentId,
            )) !== true
          )
            throw this.notFound();
          const latest = exactEvidence(
            await this.completion.lookupEvidence(locked.assignmentId),
            locked.assignmentId,
          );
          if (
            !sameEvidence(evidence, latest) ||
            latest.approvedBy !== admittedAccountId ||
            (await this.assignments.authorizeCompletion(
              admittedAccountId,
              latest,
            )) !== true
          )
            throw new ApprovalConflictError('PAYMENT_STATE_CONFLICT');
          return latest;
        },
      );
      const current = await this.sessions.checkSession(accessToken);
      if (
        current.accountId !== admittedAccountId ||
        (await this.assignments.canApprovePayment(
          admittedAccountId,
          payment.assignmentId,
        )) !== true ||
        !sameEvidence(
          evidence,
          exactEvidence(
            await this.completion.lookupEvidence(payment.assignmentId),
            payment.assignmentId,
          ),
        )
      )
        throw this.notFound();
      if (
        (await this.assignments.authorizeCompletion(
          admittedAccountId,
          evidence,
        )) !== true
      )
        throw this.notFound();
      return result;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof ApprovalConflictError) {
        if (error.code === 'PAYMENT_NOT_FOUND') {
          throw this.notFound();
        }

        throw new ConflictException({
          code: error.code,
          message:
            error.code === 'IDEMPOTENCY_CONFLICT'
              ? 'Idempotency key conflicts with an existing request'
              : 'Payment state does not permit this operation',
        });
      }

      throw this.unavailable();
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      code: 'PAYMENT_NOT_FOUND',
      message: 'Payment not found',
    });
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'PAYMENT_UNAVAILABLE',
      message: 'Payment storage is unavailable',
    });
  }
}
