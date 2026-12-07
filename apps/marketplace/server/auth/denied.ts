import 'server-only';
import type { Dependencies } from './ports.ts';
const deny = async (): Promise<never> => { throw new Error('Integration unavailable'); };
// No env flag selects a mock/accepting adapter. No network or credential store.
export const deniedDependencies: Dependencies = Object.freeze({
  callerIssuer: 'unconfigured', serviceAudience: 'unconfigured', now: Date.now,
  authority: { authorize: deny, requireCsrf: deny, requirePayloadBinding: deny, requireRecovery: deny },
  store: { reserve: deny, activate: deny, select: deny, disable: deny, claim: deny, isCurrentClaim: deny, complete: deny },
  auth: { login: deny, current: deny, lookup: deny, cancel: deny },
});
