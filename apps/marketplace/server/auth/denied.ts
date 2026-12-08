import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Dependencies } from './ports.ts';
const deny = async (): Promise<never> => { throw new Error('Integration unavailable'); };
// No env flag selects a mock/accepting adapter. No network or credential store.
export const deniedDependencies: Dependencies = Object.freeze({
  callerIssuer: 'unconfigured', serviceAudience: 'unconfigured', now: Date.now, newAttemptComponent: randomUUID,
  authority: { authorize: deny, requireCsrf: deny, requirePayloadBinding: deny, requireVerificationBinding: deny, requireHistoricalDisclosure: deny, requireRecovery: deny, admissionRecovery: deny },
  store: { reserve: deny, prepareAdmission: deny, associateAttempt: deny, activate: deny, select: deny, disable: deny, claim: deny, isCurrentClaim: deny, isDisabledForRecovery: deny, complete: deny },
  auth: { namespace: deny, reserveAdmission: deny, consumeAdmission: deny, login: deny, current: deny, lookup: deny, cancel: deny, cancelAdmission: deny },
});
