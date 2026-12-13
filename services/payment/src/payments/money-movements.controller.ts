import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UnauthorizedException,
  UseFilters,
} from '@nestjs/common';
import { MoneyMovementService } from './money-movements';
import { PaymentExceptionFilter } from './payment-exception.filter';

@Controller('internal/v1/payments')
@UseFilters(PaymentExceptionFilter)
export class MoneyMovementsController {
  constructor(private readonly movements: MoneyMovementService) {}
  private credential(value: string | undefined) {
    if (!value || !/^Bearer [\x21-\x7e]{1,4096}$/.test(value))
      throw new UnauthorizedException({ code: 'SERVICE_AUTH_INVALID' });
    return value.slice(7);
  }
  private body(value: unknown, keys: string[]): Record<string, string> {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).sort().join() !== keys.sort().join() ||
      Object.values(value).some((v) => typeof v !== 'string')
    ) {
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    }
    return value as Record<string, string>;
  }
  @Post('refunds')
  @HttpCode(200)
  refund(
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
  ) {
    const token = this.credential(auth),
      b = this.body(body, ['operationId', 'paymentId', 'amountMinor']);
    return this.movements.request(
      {
        kind: 'REFUND',
        operationId: b.operationId,
        paymentId: b.paymentId,
        amountMinor: b.amountMinor,
      },
      token,
    );
  }
  @Post('withdrawals')
  @HttpCode(200)
  withdraw(
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
  ) {
    const token = this.credential(auth),
      b = this.body(body, ['operationId', 'amountMinor']);
    return this.movements.request(
      {
        kind: 'WITHDRAWAL',
        operationId: b.operationId,
        amountMinor: b.amountMinor,
      },
      token,
    );
  }
  @Get('withdrawals')
  history(
    @Headers('authorization') auth: string | undefined,
    @Query() query: Record<string, string>,
  ) {
    const token = this.credential(auth);
    if (
      Object.keys(query).some((k) => !['offset', 'limit'].includes(k)) ||
      Object.values(query).some(
        (v) => typeof v !== 'string' || !/^\d{1,5}$/.test(v),
      )
    )
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    return this.movements.history(
      token,
      query.offset === undefined ? 0 : Number(query.offset),
      query.limit === undefined ? 25 : Number(query.limit),
    );
  }
  @Get('movements/:operationId')
  lookup(
    @Headers('authorization') auth: string | undefined,
    @Param('operationId') operationId: string,
  ) {
    return this.movements.lookup(operationId, this.credential(auth));
  }
  @Post('movements/:operationId/reconcile')
  @HttpCode(200)
  reconcile(
    @Headers('authorization') auth: string | undefined,
    @Param('operationId') operationId: string,
    @Body() body: unknown,
  ) {
    const token = this.credential(auth);
    this.body(body ?? {}, []);
    return this.movements.reconcile(operationId, token);
  }
}
