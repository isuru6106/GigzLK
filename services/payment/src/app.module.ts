import { FinancialHistoryController } from './payments/financial-history.controller';
import {
  FinancialHistoryService,
  FinancialReadAuthority,
} from './payments/financial-history';
import { RuntimeBoundaryGuard } from './runtime-boundary';
import { MoneyMovementsController } from './payments/money-movements.controller';
import {
  MoneyMovementAuthority,
  MoneyMovementRecovery,
  MoneyMovementService,
} from './payments/money-movements';
import { PaymentMutationAuthority } from './payments/completion-evidence';
import { Module } from '@nestjs/common';
import {
  PayHereCollectionController,
  PayHereHttpFactory,
} from './payhere/collection-http';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseService } from './database.service';
import { HealthController } from './health.controller';
import {
  PaymentAssignmentClient,
  PaymentCompletionClient,
  PaymentSessionClient,
} from './payments/payment-access.clients';
import { PaymentController } from './payments/payment.controller';
import { PaymentNoStoreMiddleware } from './payments/payment-no-store.middleware';
import { PaymentReadService } from './payments/payment-read.service';
import { PaymentReleaseService } from './payments/payment-release.service';
import { PaymentRepository } from './payments/payment.repository';
import { PaymentApprovalRepository } from './payments/payment-approval.repository';
import { PaymentApprovalService } from './payments/payment-approval.service';
import { PaymentHoldAuthority } from './payments/payment-hold.authority';
import { PaymentHoldService } from './payments/payment-hold.service';
import { PayHereCollectionAuthority } from './payhere/collection.ports';

@Module({
  imports: [],
  controllers: [
    AppController,
    HealthController,
    PaymentController,
    PayHereCollectionController,
    MoneyMovementsController,
    FinancialHistoryController,
  ],
  providers: [
    FinancialHistoryService,
    FinancialReadAuthority,
    RuntimeBoundaryGuard,
    AppService,
    DatabaseService,
    PaymentRepository,
    PaymentReleaseService,
    PaymentMutationAuthority,
    PaymentSessionClient,
    PaymentAssignmentClient,
    PaymentCompletionClient,
    PaymentApprovalRepository,
    PaymentApprovalService,
    PaymentReadService,
    PaymentHoldAuthority,
    PaymentHoldService,
    PayHereCollectionAuthority,
    PayHereHttpFactory,
    MoneyMovementAuthority,
    MoneyMovementRecovery,
    MoneyMovementService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(PaymentNoStoreMiddleware)
      .forRoutes(
        PaymentController,
        PayHereCollectionController,
        MoneyMovementsController,
        FinancialHistoryController,
      );
  }
}
