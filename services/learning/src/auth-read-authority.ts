import { ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { LearningReadAction, LearningReadPorts, LearningReadScope } from './read-host';
import type { LearningSessionLookup } from './auth-session-client';
import { localCheck, reviewedGate } from './runtime-boundary';

export type LearningCallerRegistration = Readonly<{
  id: string; version: number; issuer: string; subject: string;
  audience: string; authAudience: string; callerScope: string; restoreEpoch: string; preflightMs: number;
}>;
export type LearningReadTarget = Readonly<{
  method: 'GET'; path: string; courseId: string; actions: readonly LearningReadAction[];
}>;
// Trusted admission output, NOT a browser DTO, assertion claims parser or new wire proof.
// Admission must independently verify the registered BFF proof, exact delegation,
// current custody and durably consume replay before returning this association.
export type LearningReadDelegation = Readonly<{
  invocationId: string; registrationId: string; registrationVersion: number;
  callerIssuer: string; callerSubject: string; serviceAudience: string; callerScope: string;
  delegationId: string; delegationVersion: number; restoreEpoch: string;
  method: 'GET'; path: string; courseId: string; learnerId: string; sessionId: string;
  actions: readonly LearningReadAction[]; issuedAt: number; expiresAt: number;
  accessExpiresAt: number; accessToken: string;
}>;
export type LearningReadEvidence = Readonly<Omit<LearningReadDelegation,'accessToken'> & {sessionExpiresAt: number}>;
export interface LearningReadAdmission {
  admit(request: unknown, target: LearningReadTarget, signal: AbortSignal): Promise<LearningReadDelegation>;
  // Synchronous local revocation/freshness/restore fence. No network, token replay,
  // asynchronous registry access or replacement of the captured identity under locks.
  requireCurrent(evidence: LearningReadEvidence, action: LearningReadAction): void;
  assertCurrent(): void;
}
const unavailable = () => new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});
const uuid = (v: unknown): v is string => typeof v==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const reference = (v: unknown): v is string => typeof v==='string' && /^[\x21-\x7e]{1,255}$/.test(v);
export function createLearningReadAuthority(
  env: NodeJS.ProcessEnv, input: LearningCallerRegistration,
  admission: LearningReadAdmission, sessions: LearningSessionLookup,
): LearningReadPorts {
  if (!input || !admission || typeof admission.admit!=='function' || typeof admission.requireCurrent!=='function' ||
      typeof admission.assertCurrent!=='function' || typeof sessions?.check!=='function') throw unavailable();
  const gate = reviewedGate(env,admission.assertCurrent.bind(admission));
  const current = () => { try { gate(); } catch (error) {
    if (error instanceof HttpException && [401,403,503].includes(error.getStatus())) throw error;
    throw unavailable();
  } };
  const r = Object.freeze({...input}), admit = admission.admit.bind(admission), checkSession = sessions.check.bind(sessions);
  const requireLocal = admission.requireCurrent.bind(admission);
  if (![r.id,r.issuer,r.subject,r.audience,r.authAudience,r.callerScope].every(reference) ||
      r.audience===r.authAudience || ['marketplace','MARKETPLACE','admin','ADMIN'].includes(r.audience) || ['marketplace','MARKETPLACE','admin','ADMIN'].includes(r.authAudience) || !uuid(r.restoreEpoch) ||
      !Number.isSafeInteger(r.version) || r.version<1 || !Number.isSafeInteger(r.preflightMs) || r.preflightMs<1 || r.preflightMs>3000) throw unavailable();
  const records = new WeakMap<object,LearningReadEvidence>(), used = new WeakSet<object>();
  const local = (e: LearningReadEvidence, action: LearningReadAction) => {
    current();const now = Date.now();
    if (e.accessExpiresAt<=now || e.sessionExpiresAt<=now) throw new HttpException({code:'SESSION_INVALID'},401);
    if (e.expiresAt<=now || !e.actions.includes(action)) throw unavailable();
    try { localCheck(()=>requireLocal(e,action)); } catch (error) {
      if(error instanceof HttpException && [401,403,503].includes(error.getStatus()))throw error;
      throw unavailable();
    }
    current();
    if (e.expiresAt<=Date.now()) throw unavailable();
  };
  const evidence = (proof: Readonly<object>) => {
    current();const e = records.get(proof); if (!e) throw unavailable();return e;
  };
  current();
  return Object.freeze({
    assertCurrent: current,
    async authenticate(request: unknown) {
      current();if (!request || typeof request!=='object') throw unavailable();
      const req = request as {method?:unknown;url?:unknown};
      const match = typeof req.url==='string' ? /^\/api\/v1\/learning\/courses\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(\/progress)?$/.exec(req.url) : null;
      if (req.method!=='GET' || !match) throw new ForbiddenException({code:'FORBIDDEN'});
      const target = Object.freeze({method:'GET' as const,path:req.url as string,courseId:match[1],
        actions:Object.freeze<LearningReadAction[]>([match[2]?'READ_PROGRESS':'READ','DISCLOSE'])});
      const controller = new AbortController();
      const timer = setTimeout(()=>controller.abort(),r.preflightMs);
      const bounded = <T>(work: Promise<T>) => new Promise<T>((resolve,reject)=>{
        const stop=()=>reject(unavailable());if(controller.signal.aborted){void work.catch(()=>{});stop();return;}
        controller.signal.addEventListener('abort',stop,{once:true});
        work.then(v=>{controller.signal.removeEventListener('abort',stop);resolve(v);},error=>{controller.signal.removeEventListener('abort',stop);reject(error);});
      });
      try {
        const source = await bounded(admit(request,target,controller.signal));current();
        const now = Date.now();
        if (!source || typeof source!=='object' || !Object.isFrozen(source) || used.has(source) ||
            !/^[0-9a-f]{32}$/.test(source.invocationId) || source.registrationId!==r.id || source.registrationVersion!==r.version ||
            source.callerIssuer!==r.issuer || source.callerSubject!==r.subject || source.serviceAudience!==r.audience ||
            source.callerScope!==r.callerScope || source.restoreEpoch!==r.restoreEpoch || !reference(source.delegationId) ||
            !Number.isSafeInteger(source.delegationVersion) || source.delegationVersion<1 ||
            source.method!==target.method || source.path!==target.path || source.courseId!==target.courseId ||
            !uuid(source.learnerId) || !uuid(source.sessionId) || !Array.isArray(source.actions) ||
            source.actions.length!==2 || [...source.actions].sort().join()!==[...target.actions].sort().join() ||
            !Number.isSafeInteger(source.issuedAt) || !Number.isSafeInteger(source.expiresAt) ||
            source.issuedAt>now || source.expiresAt<=now || source.expiresAt-source.issuedAt>30000 ||
            !Number.isSafeInteger(source.accessExpiresAt) || source.accessExpiresAt<source.expiresAt ||
            typeof source.accessToken!=='string' || !/^[\x21-\x7e]{1,16384}$/.test(source.accessToken)) throw unavailable();
        used.add(source);
        const fact = await bounded(checkSession(source.accessToken,controller.signal));
        controller.signal.throwIfAborted();current();
        if (fact.status!=='ACTIVE' || fact.audience!=='marketplace' || fact.accountId!==source.learnerId || fact.sessionId!==source.sessionId ||
            !Number.isSafeInteger(fact.sessionExpiresAt) || fact.sessionExpiresAt<source.expiresAt) throw unavailable();
        // Copy only non-secret captured evidence. Neither the returned proof nor
        // locked local callbacks retain user credentials or browser headers.
        const e: LearningReadEvidence = Object.freeze({invocationId:source.invocationId,registrationId:r.id,registrationVersion:r.version,
          callerIssuer:r.issuer,callerSubject:r.subject,serviceAudience:r.audience,callerScope:r.callerScope,
          delegationId:source.delegationId,delegationVersion:source.delegationVersion,restoreEpoch:r.restoreEpoch,
          method:target.method,path:target.path,courseId:target.courseId,learnerId:source.learnerId,sessionId:source.sessionId,
          actions:target.actions,issuedAt:source.issuedAt,expiresAt:source.expiresAt,accessExpiresAt:source.accessExpiresAt,sessionExpiresAt:fact.sessionExpiresAt});
        for(const action of target.actions)local(e,action);
        const proof = Object.freeze({});records.set(proof,e);return proof;
      } catch(error) {
        if(error instanceof HttpException)throw error;throw unavailable();
      } finally {clearTimeout(timer);controller.abort();}
    },
    async resolve(proof: Readonly<object>) {
      const e=evidence(proof);local(e,e.actions[0]);return Object.freeze({learnerId:e.learnerId,callerScope:e.callerScope});
    },
    requireRead(proof: Readonly<object>, action: LearningReadAction, scope: LearningReadScope) {
      const e=evidence(proof);
      if(scope.courseId!==e.courseId || scope.learnerId!==e.learnerId || scope.callerScope!==e.callerScope ||
          !e.actions.includes(action))throw new ForbiddenException({code:'FORBIDDEN'});
      local(e,action);
    },
  });
}
