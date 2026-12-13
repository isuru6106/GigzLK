import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';

export function isPaymentTransactionConflict(error: unknown): boolean {
  // Prisma's PostgreSQL adapter can surface a known aborted transaction directly
  // from COMMIT. Do not retry ambiguous disconnects or ordinary authority errors.
  if (error instanceof Error && error.name === 'DriverAdapterError') {
    const cause = error.cause as
      { kind?: unknown; originalCode?: unknown } | undefined;
    return (
      cause?.kind === 'TransactionWriteConflict' &&
      (cause.originalCode === '40001' || cause.originalCode === '40P01')
    );
  }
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
