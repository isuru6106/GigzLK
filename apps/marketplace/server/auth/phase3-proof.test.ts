import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {generateKeyPairSync} from 'node:crypto';
import {createPhase3ProofIssuer} from './phase3-proof.ts';
import {canonicalProofBytes,type PayloadProofV1} from './payload-proof.ts';
const data=JSON.parse(await readFile(new URL('../../../../services/auth/test-fixtures/payload-proof-v1-golden.json',import.meta.url),'utf8')) as {testKeyHex:string;vectors:Array<{proof:PayloadProofV1;proofHex:string;input:Record<string,string>}>};
const keys=generateKeyPairSync('rsa',{modulusLength:2048});
for(const vector of data.vectors)test('Phase3 invocation signer has byte-for-byte shared vector parity: '+vector.proof.action+'/'+vector.proof.stage,()=>{
  const p=vector.proof,key=Buffer.from(data.testKeyHex,'hex');const issuer=createPhase3ProofIssuer({commitmentKey:key,commitmentKeyId:p.payloadCommitment.keyId,signingKey:keys.privateKey,issuer:p.callerIssuer,subject:'fixture',audience:p.serviceAudience,signingKeyId:'fixture',now:()=>p.deadline-1000,assertCurrent(){}});
  key.fill(255); // Defensive key copy, no shared-vector mutation.
  const signed=issuer.issue({callerIssuer:p.callerIssuer,serviceAudience:p.serviceAudience,application:p.application,contextBinding:p.contextBinding,bffEpoch:p.bffEpoch,operationId:p.operationId,operationFence:1,selectionGeneration:1,...(p.admission?{admission:p.admission}:{})},p.action,vector.input,p.deadline,p.stage);
  assert.equal(canonicalProofBytes(signed.proof).toString('hex'),vector.proofHex);assert.deepEqual(signed.proof,p);assert.ok(Object.isFrozen(signed));
});
