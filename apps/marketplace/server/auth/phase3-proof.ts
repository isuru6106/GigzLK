import 'server-only';
import {randomBytes,type KeyObject} from 'node:crypto';
import {createPayloadProof,signPayloadProof,proofPaths,payloadProofVersion,type PayloadProofV1} from './payload-proof.ts';
import type {Binding,PreAdmissionBinding} from './ports.ts';
export type Phase3ProofIssuer = ReturnType<typeof createPhase3ProofIssuer>;
export function createPhase3ProofIssuer(options: Readonly<{
  commitmentKeyId:string; commitmentKey:Buffer; signingKey:KeyObject;
  issuer:string;subject:string;audience:string;signingKeyId:string;
  now():number;assertCurrent():void;
}>) {
  const key=Buffer.from(options.commitmentKey);
  const o=Object.freeze({...options,now:options.now.bind(options),assertCurrent:options.assertCurrent.bind(options)});
  return Object.freeze({
    issue(binding:PreAdmissionBinding|Binding,action:PayloadProofV1['action'],payload:unknown,deadline:number,stage:PayloadProofV1['stage']='PAYLOAD') {
      const gate:unknown=o.assertCurrent(); if(gate!==undefined){if(typeof(gate as {then?:unknown})?.then==='function')void Promise.resolve(gate).catch(()=>{});throw Error('Proof authority unavailable');}
      const now=o.now();if(!Number.isSafeInteger(now)||!Number.isSafeInteger(deadline)||deadline<=now||deadline>now+30000||binding.callerIssuer!==o.issuer||binding.serviceAudience!==o.audience)throw Error('Proof binding unavailable');
      const proof=createPayloadProof({version:payloadProofVersion,stage,callerIssuer:binding.callerIssuer,serviceAudience:binding.serviceAudience,application:binding.application,
        contextBinding:binding.contextBinding,bffEpoch:binding.bffEpoch,operationId:binding.operationId,action,method:'POST',path:proofPaths[action],deadline,
        admission:stage==='VERIFICATION'&&'admission' in binding?binding.admission:null},o.commitmentKeyId,key,payload);
      return signPayloadProof({issuer:o.issuer,subject:o.subject,audience:o.audience,keyId:o.signingKeyId,issuedAt:now,expiresAt:deadline,nonce:randomBytes(16).toString('hex'),proof},o.signingKey);
    },
  });
}
