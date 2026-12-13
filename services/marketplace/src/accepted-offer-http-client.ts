import { Pool } from 'pg';
import { parseStrictJsonObject } from './marketplace-access';
export type HandoffOperation = Readonly<{
  requestKey: string;
  offerId: string;
  offerRevision: number;
  contractRevision: number;
}>;
export type HandoffOutcome =
  | Readonly<{
      status: 'RECORDED';
      operation: HandoffOperation;
      contractId: string;
      assignmentId: string;
    }>
  | Readonly<{
      status: 'RECOVERY_PENDING' | 'CONFLICT';
      operation: HandoffOperation;
    }>;
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const rev = (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2147483647;
export class AcceptedOfferHttpClient {
  private readonly origin: string;
  private readonly current: () => void;
  private readonly assertion: (s: AbortSignal) => Promise<string>;
  constructor(
    profile: 'REVIEWED_NON_PRODUCTION',
    origin: string,
    assertion: (s: AbortSignal) => Promise<string>,
    // Must check the original captured principal/registration version, audience
    // and action; never resolve a replacement registration when superseded.
    current: () => void,
  ) {
    const u = new URL(origin);
    if (
      profile !== 'REVIEWED_NON_PRODUCTION' ||
      process.env.NODE_ENV === 'production' ||
      u.pathname !== '/' ||
      u.search ||
      u.hash ||
      u.username ||
      u.password ||
      (u.protocol !== 'https:' &&
        !(
          u.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
        )) ||
      typeof assertion !== 'function' ||
      typeof current !== 'function'
    )
      throw Error('Reviewed Contract client configuration required');
    this.origin = u.origin;
    this.current = current;
    this.assertion = assertion;
  }
  private check() {
    if (process.env.NODE_ENV === 'production')
      throw Error('Production Contract delivery unavailable');
    const result: unknown = this.current();
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function')
        void Promise.resolve(result).catch(() => {});
      throw Error('Current Contract delivery authority required');
    }
  }
  submit(operation: HandoffOperation) {
    return this.attempt(operation, false);
  }
  reconcile(operation: HandoffOperation) {
    return this.attempt(operation, true);
  }
  private async attempt(
    input: HandoffOperation,
    lookup: boolean,
  ): Promise<HandoffOutcome> {
    const operation = Object.freeze({ ...input });
    if (
      Object.keys(operation).sort().join() !==
        'contractRevision,offerId,offerRevision,requestKey' ||
      !uuid(operation.requestKey) ||
      !uuid(operation.offerId) ||
      !rev(operation.offerRevision) ||
      !rev(operation.contractRevision)
    )
      throw Error('Invalid original handoff binding');
    const pending = () =>
      Object.freeze({ status: 'RECOVERY_PENDING' as const, operation });
    const signal = AbortSignal.timeout(5000);
    try {
      this.check();
      const assertion = await this.assertion(signal);
      signal.throwIfAborted();
      if (
        assertion.length > 4096 ||
        !/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+$/.test(assertion)
      )
        return pending();
      // Recheck the same captured authority after deferred signing. No await may
      // separate this check from dispatch. This is not remote atomic authorization.
      this.check();
      const response = await fetch(
        this.origin +
          (lookup
            ? '/internal/contracts/handoff/results/' + operation.requestKey
            : '/internal/contracts/handoff/accepted-offer'),
        {
          method: lookup ? 'GET' : 'POST',
          redirect: 'error',
          signal,
          headers: {
            Authorization: 'Bearer ' + assertion,
            'Accept-Encoding': 'identity',
            ...(lookup
              ? {}
              : {
                  'Content-Type': 'application/json',
                  'Idempotency-Key': operation.requestKey,
                }),
          },
          ...(lookup
            ? {}
            : {
                body: JSON.stringify({
                  offerId: operation.offerId,
                  offerRevision: operation.offerRevision,
                  contractRevision: operation.contractRevision,
                }),
              }),
        },
      );
      const reader = response.body?.getReader();
      if (!reader) return pending();
      const chunks: Buffer[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > 8192) {
            void reader.cancel().catch(() => {});
            return pending();
          }
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
      const body = parseStrictJsonObject(Buffer.concat(chunks));
      signal.throwIfAborted();
      this.check();
      if (response.status === 409 && body.code === 'HANDOFF_BINDING_CONFLICT')
        return Object.freeze({ status: 'CONFLICT', operation });
      if (
        response.status !== 200 ||
        body.status !== 'RECORDED' ||
        Object.keys(body).sort().join() !==
          'assignmentId,contractId,contractRevision,offerId,offerRevision,requestKey,status' ||
        body.requestKey !== operation.requestKey ||
        body.offerId !== operation.offerId ||
        body.offerRevision !== operation.offerRevision ||
        body.contractRevision !== operation.contractRevision ||
        !uuid(body.contractId) ||
        !uuid(body.assignmentId)
      )
        return pending();
      return Object.freeze({
        status: 'RECORDED',
        operation,
        contractId: body.contractId,
        assignmentId: body.assignmentId,
      });
    } catch {
      return pending();
    }
  }
}
// Read only the original durable acceptance. No network call or worker is started here.
// Candidate key rule: original persisted offer UUID, scoped by the verified Marketplace issuer.
export async function prepareAcceptedOfferHandoff(
  pool: Pool,
  offerId: string,
  contractRevision: number,
): Promise<HandoffOperation> {
  if (!uuid(offerId) || !rev(contractRevision))
    throw Error('Invalid handoff reference');
  const row = (
    await pool.query(
      'SELECT payload FROM marketplace_contract_handoff WHERE offer_id=$1',
      [offerId],
    )
  ).rows[0];
  const p = row?.payload;
  if (!p || p.id !== offerId || p.state !== 'ACCEPTED' || !rev(p.revision))
    throw Error('Authoritative acceptance unavailable');
  return Object.freeze({
    requestKey: offerId,
    offerId,
    offerRevision: p.revision,
    contractRevision,
  });
}

// Explicit one-shot application action only; no scheduler or startup dispatch.
export async function deliverAcceptedOfferOnce(pool:Pool,client:AcceptedOfferHttpClient,offerId:string,contractRevision:number){
 return client.submit(await prepareAcceptedOfferHandoff(pool,offerId,contractRevision));
}
