import { ServiceUnavailableException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { createRegisteredLearningAdmission, type RegisteredLearningOwner, type RegisteredLearningBindings } from './registered-bridge-ports';
import { createLearningReadAuthority, type LearningReadAdmission } from './auth-read-authority';
import { createLearningIndependentControlAdapter, learningControlCheckpoint } from './independent-control';
import { type LearningCompositionState, type LearningCompositionStorage, requireVerifiedLearningComposition } from './composition-storage';
import type { LearningSessionLookup } from './auth-session-client';
import type { LearningRetainedAssociation } from './delegation-bridge';
import { localCheck, reviewedGate } from './runtime-boundary';

export type StoredLearningBindings = Pick<RegisteredLearningBindings,'consumeInvocation'|'readCustody'|'requireCurrent'>;
export type StoredLearningOptions = Readonly<{
  storage: LearningCompositionStorage; owner: RegisteredLearningOwner; bindings: StoredLearningBindings;
  // M2-owned independent check of #426 live issuer/receiver/grant-issuer records,
  // approval windows, actual public-key/kid inventory and revocation propagation.
  // Persisted approval text or this callback's mere existence grants no authority.
  requireRegistrationCurrent(state: LearningCompositionState): void;
  preflightMs: number; maxInFlight: number; maxRetained: number; maxControlAgeMs: number;
}>;
const unavailable=()=>new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});
/** Explicit composition only. No main/module/startup imports or environment loader. */
function compose(env:NodeJS.ProcessEnv,options?:StoredLearningOptions) {
  let disabled=false;
  const enabled=()=>{
    if(env.DOMAIN_ATTACHMENT_READY!=='True'||env.LEARNING_COMPOSITION_STORAGE_ENABLED!=='true'||env.LEARNING_COMPOSITION_STORAGE_PROFILE!=='LOCAL_REVIEWED_V1')disabled=true;
    if(disabled)throw unavailable();
  };
  enabled();
  try {
    if(!options||!options.storage||typeof options.storage.capture!=='function'||typeof options.requireRegistrationCurrent!=='function'||!options.owner||!options.bindings)throw unavailable();
    const o=options,b=o.bindings,registrationCurrent=o.requireRegistrationCurrent.bind(o);
    const captured=o.storage.capture();requireVerifiedLearningComposition(captured);
    const state=captured.state,registration=Object.freeze({...state.registration,preflightMs:o.preflightMs});
    const reviewed=reviewedGate(env,()=>{});
    const current=()=>{try{
      enabled();reviewed();requireVerifiedLearningComposition(captured);const now=Date.now();
      if(state.approval.state!=='APPROVED'||state.activation.state!=='REVIEWED'||state.custody.state!=='ENABLED'||
        state.approval.notBeforeMs>now||state.approval.expiresAtMs<=now)throw unavailable();
      localCheck(()=>registrationCurrent(state));requireVerifiedLearningComposition(captured);
      if(state.approval.notBeforeMs>Date.now()||state.approval.expiresAtMs<=Date.now())throw unavailable();
    }catch{throw unavailable();}};
    current();
    const independent=createLearningIndependentControlAdapter({authorityId:state.control.authorityId,restoreEpoch:state.control.restoreEpoch,maxControlAgeMs:o.maxControlAgeMs},{
      readVerified(){current();return{record:state.control,checkpoint:learningControlCheckpoint(state.control)};},
      compareAndSwap(){throw unavailable();},
    });
    const associationCurrent=(association:Readonly<LearningRetainedAssociation>)=>{
      current();if(!isDeepStrictEqual(association.ticket.registration,state.registration)||association.ticket.binding.admission.namespaceId!==state.custody.namespaceId||
        association.ticket.binding.bffEpoch!==state.custody.bffEpoch)throw unavailable();
    };
    const admission=createRegisteredLearningAdmission(env,{registration,owner:o.owner,maxInFlight:o.maxInFlight,maxRetained:o.maxRetained,bindings:{
      async consumeInvocation(invocation,target,signal){current();signal.throwIfAborted();const result=await b.consumeInvocation(invocation,target,signal);signal.throwIfAborted();current();return result;},
      async readCustody(association,signal){associationCurrent(association);signal.throwIfAborted();const result=await b.readCustody(association,signal);signal.throwIfAborted();associationCurrent(association);return result;},
      readLocalControl(){current();return independent.readLocalControl();},
      assertIndependentCurrent(control){current();independent.assertIndependentCurrent(control);},
      requireCurrent(association,action,control){associationCurrent(association);independent.assertIndependentCurrent(control);localCheck(()=>b.requireCurrent(association,action,control));current();},
    }},{authorityId:state.control.authorityId,maxControlAgeMs:o.maxControlAgeMs,maxInFlight:o.maxInFlight,maxRetained:o.maxRetained});
    // Delegate ratified error branding/projections entirely to #428. Storage and
    // registration-current failures are always fixed AUTH_UNAVAILABLE.
    return {admission,registration};
  }catch{throw unavailable();}
}
export function createStoredLearningAdmission(env:NodeJS.ProcessEnv=process.env,options?:StoredLearningOptions):LearningReadAdmission {
  return compose(env,options).admission;
}
export function createStoredLearningReadPorts(env:NodeJS.ProcessEnv,options:StoredLearningOptions,sessions:LearningSessionLookup){
  const {admission,registration}=compose(env,options);
  return createLearningReadAuthority(env,registration,admission,sessions);
}
