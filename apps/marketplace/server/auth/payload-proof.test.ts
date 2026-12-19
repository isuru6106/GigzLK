import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapshotPayloadProof,payloadProofVersion} from './payload-proof.ts';
import type {Binding} from './ports.ts';
const binding:Binding={callerIssuer:'bff',serviceAudience:'auth-internal',application:'MARKETPLACE',contextBinding:'original-context',operationId:'original-operation',bffEpoch:'epoch',selectionGeneration:1,operationFence:1,admission:{namespaceId:'namespace',epoch:'auth-epoch',attemptComponent:'component',attemptId:'attempt'}};
const expected={stage:'PAYLOAD' as const,action:'LOGIN' as const,deadline:2000};
const proof=()=>({version:payloadProofVersion,stage:'PAYLOAD',callerIssuer:binding.callerIssuer,serviceAudience:binding.serviceAudience,application:'MARKETPLACE',contextBinding:binding.contextBinding,bffEpoch:binding.bffEpoch,operationId:binding.operationId,action:'LOGIN',method:'POST',path:'/api/v1/auth/login',payloadCommitment:{algorithm:'HMAC-SHA-256',keyId:'test-only-key-id',digest:'a'.repeat(64)},deadline:2000,admission:null});
test('versioned proof snapshots caller/service vs application/context/operation/deadline without granting authority',()=>{
  const input=proof(),snapshot=snapshotPayloadProof(input,binding,expected,1000);input.payloadCommitment.digest='b'.repeat(64);
  assert.equal(snapshot.payloadCommitment.digest,'a'.repeat(64));assert.ok(Object.isFrozen(snapshot));assert.ok(Object.isFrozen(snapshot.payloadCommitment));
  for(const key of Object.keys(proof())){const input:Record<string,unknown>={...proof()};delete input[key];assert.throws(()=>snapshotPayloadProof(input,binding,expected,1000));}
  for(const [key,value] of Object.entries({version:'V2',callerIssuer:'other',serviceAudience:'MARKETPLACE',application:'ADMIN',contextBinding:'other',bffEpoch:'stale',operationId:'replacement',action:'REGISTER',method:'GET',path:'/internal/v1/auth/login',deadline:2001,password:'secret'}))assert.throws(()=>snapshotPayloadProof({...proof(),[key]:value},binding,expected,1000));
  assert.throws(()=>snapshotPayloadProof(proof(),binding,expected,2000));assert.throws(()=>snapshotPayloadProof({...proof(),payloadCommitment:{...proof().payloadCommitment,algorithm:'SHA-256'}},binding,expected,1000));
});
test('verification proof additionally pins exact persisted original Auth association',()=>{
  const input={...proof(),stage:'VERIFICATION',admission:{...binding.admission}},exp={...expected,stage:'VERIFICATION' as const};
  const snapshot=snapshotPayloadProof(input,binding,exp,1000);input.admission.attemptId='changed';assert.equal(snapshot.admission!.attemptId,'attempt');assert.ok(Object.isFrozen(snapshot.admission));
  assert.throws(()=>snapshotPayloadProof(input,binding,exp,1000));assert.throws(()=>snapshotPayloadProof({...proof(),stage:'VERIFICATION'},binding,exp,1000));
});
