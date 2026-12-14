import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Query,
  UnauthorizedException,
  UseFilters,
} from '@nestjs/common';
import { FinancialHistoryService } from './financial-history';
import { PaymentExceptionFilter } from './payment-exception.filter';
@Controller('internal/v1/payments/:paymentId')
@UseFilters(PaymentExceptionFilter)
export class FinancialHistoryController {
  constructor(private readonly service: FinancialHistoryService) {}
  private credential(auth: string | undefined) {
    if (!auth || !/^Bearer [\x21-\x7e]{1,4096}$/.test(auth))
      throw new UnauthorizedException({ code: 'SERVICE_AUTH_INVALID' });
    return auth.slice(7);
  }
  @Get('financial-history')
  @Header('Cache-Control', 'no-store')
  history(
    @Headers('authorization') auth: string | undefined,
    @Param('paymentId') id: string,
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
    return this.service.history(
      token,
      id,
      Number(query.offset ?? '0'),
      Number(query.limit ?? '25'),
    );
  }
  @Get('release-statement')
  @Header('Cache-Control', 'no-store')
  statement(
    @Headers('authorization') auth: string | undefined,
    @Param('paymentId') id: string,
    @Query() query: Record<string, string>,
  ) {
    const token = this.credential(auth);
    if (Object.keys(query).length)
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    return this.service.document(token, id);
  }
}
