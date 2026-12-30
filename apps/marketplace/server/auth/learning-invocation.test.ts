import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { coordinateLearningInvocations, learningTicketSnapshot } from "./learning-invocation.ts";
import type { LocalBffCustody } from "./local-custody.ts";
import type { LearningReadTicket, LearningReadEvidence } from "../upstreams/learning-read-business.ts";
const ref=()=>randomBytes(32).toString('base64url');
function fixture() {
  const now=Date.now(),courseId=randomUUID();
  const ticket:LearningReadTicket={invocationId:randomBytes(16).toString('hex'),registration:{id:'learning',version:1,issuer:'bff',subject:'bff',audience:'learning',authAudience:'auth',callerScope:'read',restoreEpoch:randomUUID()},binding:{callerIssuer:'bff',serviceAudience:'auth',application:'MARKETPLACE',contextBinding:ref(),bffEpoch:ref(),operationId:randomUUID(),selectionGeneration:0,operationFence:1,admission:{namespaceId:randomUUID(),epoch:randomUUID(),attemptComponent:randomUUID(),attemptId:randomUUID()}},authenticatedContextId:ref(),authenticatedEpoch:ref(),method:'GET',path:'/internal/v1/learning/courses/'+courseId,courseId,actions:['READ','DISCLOSE'],learnerId:randomUUID(),sessionId:randomUUID(),accessExpiresAt:now+30000,sessionExpiresAt:now+30000,issuedAt:now,expiresAt:now+10000};
  const events:string[]=[], receipts=new Map<string,LearningReadEvidence|undefined>();
  let revoked=false, uncertain=false, issues=0, aborted=false;
  // Synthetic port model. Real restricted-LOGIN SQL evidence lives in the host integration.
  const custody={
    assertLearningCurrent(){if(revoked)throw Error('fenced');},
    async reserveLearningInvocation(t:LearningReadTicket){events.push('reserve');if(receipts.has(t.invocationId))throw Error('original retained');receipts.set(t.invocationId,undefined);},
    async learningSelected(){return {accessToken:'server-only-secret'};},
    async associateLearningInvocation(e:LearningReadEvidence){events.push('associate');if(revoked)throw Error('fenced');if(uncertain)throw Error('commit acknowledgement lost');receipts.set(e.ticket.invocationId,e);},
  } as unknown as LocalBffCustody;
  const authority=coordinateLearningInvocations(custody,{
    assertCurrent(){},requireCurrent(){},
    async issue(t){events.push('issue');issues++;if(aborted)throw Error('aborted');return {evidence:{ticket:t,delegationId:'delegation',delegationVersion:1},credentials:{authorization:'Bearer server-only-assertion'}};},
  });
  const controller=new AbortController(),budget={signal:controller.signal,remainingMs:()=>10000,assertCurrent(){if(aborted)throw Error('aborted');}};
  return {ticket,events,receipts,authority,budget,issues:()=>issues,revoke:()=>{revoked=true;},loseAck:()=>{uncertain=true;},abort:()=>{aborted=true;}};
}
test('Learning issuance reserves before signing and associates durably before returning credentials',async()=>{
  const f=fixture();const result=await f.authority.issue(f.ticket,'server-only-secret',f.budget);
  assert.deepEqual(f.events,['reserve','issue','associate']);assert.ok(Object.isFrozen(result.evidence.ticket.binding.admission));
  assert.equal(JSON.stringify([...f.receipts]).includes('server-only-secret'),false);
  assert.equal(JSON.stringify([...f.receipts]).includes('server-only-assertion'),false);
  await assert.rejects(f.authority.issue(f.ticket,'server-only-secret',f.budget),/retained/);assert.equal(f.issues(),1);
});
test('Learning association lost acknowledgement preserves original pending receipt without re-issuing',async()=>{
  const f=fixture();f.loseAck();await assert.rejects(f.authority.issue(f.ticket,'server-only-secret',f.budget));
  assert.ok(f.receipts.has(f.ticket.invocationId));assert.equal(f.receipts.get(f.ticket.invocationId),undefined);
  await assert.rejects(f.authority.issue(f.ticket,'server-only-secret',f.budget));assert.equal(f.issues(),1);
});
test('local logout/fencing denies current Learning disclosure immediately',async()=>{
  const f=fixture();const {evidence}=await f.authority.issue(f.ticket,'server-only-secret',f.budget);f.revoke();
  assert.throws(()=>f.authority.requireCurrent(evidence,'DISCLOSE'),/fenced/);
});
test('changed custody secret cannot reach issuer after durable reservation',async()=>{
  const f=fixture();await assert.rejects(f.authority.issue(f.ticket,'wrong-secret',f.budget));assert.equal(f.issues(),0);assert.ok(f.receipts.has(f.ticket.invocationId));
});
test('Learning receipt snapshots reject unknown secret fields and detach nested values',()=>{
  const f=fixture();assert.throws(()=>learningTicketSnapshot({...f.ticket,accessToken:'secret'} as LearningReadTicket));
  const captured=learningTicketSnapshot(f.ticket);assert.notEqual(captured.binding,f.ticket.binding);assert.ok(Object.isFrozen(captured.actions));
});
