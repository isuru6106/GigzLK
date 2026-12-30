import "server-only";
import { isDeepStrictEqual } from "node:util";
import type { LearningReadTicket, LearningReadOptions, LearningReadEvidence } from "../upstreams/learning-read-business.ts";
import type { LocalBffCustody } from "./local-custody.ts";

// Whitelist the persisted non-secret association. Never persist credentials,
// cookie selectors, access tokens or service assertions with a receipt.
export function learningTicketSnapshot(ticket: LearningReadTicket): LearningReadTicket {
  const b = ticket.binding, r = ticket.registration, a = b.admission;
  const copy = {
    invocationId: ticket.invocationId,
    registration: { id:r.id, version:r.version, issuer:r.issuer, subject:r.subject, audience:r.audience, authAudience:r.authAudience, callerScope:r.callerScope, restoreEpoch:r.restoreEpoch },
    binding: { callerIssuer:b.callerIssuer, serviceAudience:b.serviceAudience, application:b.application, contextBinding:b.contextBinding, bffEpoch:b.bffEpoch, operationId:b.operationId, selectionGeneration:b.selectionGeneration, operationFence:b.operationFence,
      admission:{namespaceId:a.namespaceId, epoch:a.epoch, attemptComponent:a.attemptComponent, attemptId:a.attemptId} },
    authenticatedContextId:ticket.authenticatedContextId, authenticatedEpoch:ticket.authenticatedEpoch,
    method:ticket.method, path:ticket.path, courseId:ticket.courseId, actions:[...ticket.actions],
    learnerId:ticket.learnerId, sessionId:ticket.sessionId, accessExpiresAt:ticket.accessExpiresAt,
    sessionExpiresAt:ticket.sessionExpiresAt, issuedAt:ticket.issuedAt, expiresAt:ticket.expiresAt,
  };
  if (!isDeepStrictEqual(copy,ticket) || !/^[0-9a-f]{32}$/.test(copy.invocationId) || Buffer.byteLength(JSON.stringify(copy))>8192)
    throw Error("Learning association unavailable");
  const freeze = <T>(value:T):T => {
    if(value && typeof value==='object') { for(const child of Object.values(value)) freeze(child); Object.freeze(value); }
    return value;
  };
  return freeze(copy);
}

// BFF issuance coordination is separate from Member 4's receiving one-time replay
// consumption. A RESERVED receipt is uncertainty, never permission to re-issue.
export function coordinateLearningInvocations(custody:LocalBffCustody, authority:LearningReadOptions["authority"]):LearningReadOptions["authority"] {
  const issue = authority.issue.bind(authority), requireCurrent = authority.requireCurrent.bind(authority), assertCurrent = authority.assertCurrent.bind(authority);
  return Object.freeze({
    assertCurrent,
    requireCurrent(evidence:LearningReadEvidence, action:Parameters<typeof requireCurrent>[1]) {
      custody.assertLearningCurrent(evidence.ticket);
      return requireCurrent(evidence,action);
    },
    async issue(original, secret, budget) {
      const ticket=learningTicketSnapshot(original);
      budget.assertCurrent();
      await custody.reserveLearningInvocation(ticket);
      budget.assertCurrent();
      const selected=await custody.learningSelected(ticket);
      if(selected.accessToken!==secret) throw Error("Learning custody changed");
      budget.assertCurrent();
      const result=await issue(ticket,secret,budget);
      budget.assertCurrent();
      if(!isDeepStrictEqual(result?.evidence?.ticket,ticket) || typeof result.evidence.delegationId!=='string' || !/^[\x21-\x7e]{1,255}$/.test(result.evidence.delegationId) || !Number.isSafeInteger(result.evidence.delegationVersion) || result.evidence.delegationVersion<1 || result.evidence.delegationVersion>2147483647)
        throw Error("Learning delegation unavailable");
      // Snapshot before the next async boundary; the issuer cannot mutate it.
      const evidence=Object.freeze({ticket,delegationId:result.evidence.delegationId,delegationVersion:result.evidence.delegationVersion});
      const credentials=Object.freeze({...result.credentials});
      await custody.associateLearningInvocation(evidence);
      budget.assertCurrent();
      custody.assertLearningCurrent(ticket);
      return Object.freeze({evidence,credentials});
    },
  });
}
