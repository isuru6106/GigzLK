import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';

export function isPaymentTransactionConflict(error: unknown): boolean {
  if (!(error instanceof PrismaClientKnownRequestError)) return false;
  // Explicit row locks report PostgreSQL SQLSTATE through P2010, rather than
  // Prisma's ordinary P2034 write-conflict mapping. Retry only these states.
  const adapter = error.meta?.driverAdapterError as
    { cause?: { originalCode?: unknown } } | undefined;
  return (
    error.code === 'P2034' ||
    error.code === 'P2002' ||
    (error.code === 'P2010' &&
      [error.meta?.code, adapter?.cause?.originalCode].some(
        (code) => code === '40001' || code === '40P01',
      ))
  );
}
