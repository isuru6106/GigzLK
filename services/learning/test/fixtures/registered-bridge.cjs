// Explicit synthetic issuer/replay/custody/control providers. No live calls.
const {randomUUID,randomBytes}=require('node:crypto'),{HttpException}=require('@nestjs/common');
function fixture(){
 const now=Date.now(),epoch=randomUUID(),learnerId=randomUUID(),sessionId=randomUUID(),courseId=randomUUID();
 const env={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',DOMAIN_ATTACHMENT_READY:'True'};
 const registration={id:'fixture-learning-registration',version:1,issuer:'urn:gigzlk:local:bff:marketplace',subject:'urn:gigzlk:local:bff:marketplace',audience:'urn:gigzlk:local:learning',authAudience:'urn:gigzlk:local:auth',callerScope:'marketplace-learning-read-v1',restoreEpoch:epoch,preflightMs:200};
 const {preflightMs,...reg}=registration,target={method:'GET',path:'/api/v1/learning/courses/'+courseId,courseId,actions:['READ','DISCLOSE']};
 const binding={callerIssuer:reg.issuer,serviceAudience:reg.authAudience,application:'MARKETPLACE',contextBinding:randomUUID(),operationId:randomUUID(),bffEpoch:randomUUID(),selectionGeneration:1,operationFence:1,admission:{namespaceId:randomUUID(),epoch:randomUUID(),attemptComponent:randomUUID(),attemptId:randomUUID()}};
 const control={authorityId:'fixture-independent',restoreEpoch:epoch,revision:1,issuedAt:now,expiresAt:now+20000,state:'CURRENT'};
 const receipts=new Map(),tokens=new Map(),proofs=new WeakMap(),grants=new WeakSet(),revokedKids=new Set();
 const flags={registered:true,restore:true,session:true,resource:'PRESENT',custody:true,consumeCalls:0,custodyCalls:0,holdConsume:null,holdCustody:null,mutate:null,descriptor:null};
 function token(kid='old'){const sec=Math.floor(Date.now()/1000),v={issuer:reg.issuer,jti:randomBytes(16).toString('hex'),issuedAt:sec,expiresAt:sec+30};
  const value='a.'+v.jti+'.c',proof=Object.freeze({});tokens.set(value,{v,kid,proof});proofs.set(proof,{v,kid});return value;}
 const owner={verifyInvocation(value,id){const r=tokens.get(value);if(!r||id!==reg.id||!flags.registered||!['old','next'].includes(r.kid)||revokedKids.has(r.kid))throw Error('PRIVATE_SERVICE_PROOF');return r.proof;},
  describeInvocation(proof){const r=proofs.get(proof);if(!r||!flags.registered||revokedKids.has(r.kid))throw Error('PRIVATE_REGISTRATION');return flags.descriptor??{registration:reg,invocation:r.v};},
  async authorize(proof,t,signal){if(!proofs.has(proof)||signal.aborted)throw Error('PRIVATE_GRANT');if(!flags.session)throw new HttpException({code:'SESSION_INVALID'},401);if(t.learnerId!==learnerId||t.sessionId!==sessionId)throw new HttpException({code:'NOT_FOUND'},404);if(flags.resource!=='PRESENT')throw new HttpException({code:flags.resource==='FOREIGN'?'NOT_FOUND':'FORBIDDEN'},flags.resource==='FOREIGN'?404:403);const p=Object.freeze({});grants.add(p);return p;},
  async awaitAuthorizationSettlement(){},
  requireCurrent(proof){if(!grants.has(proof)||!flags.session)throw new HttpException({code:'SESSION_INVALID'},401);if(!flags.registered)throw Error('PRIVATE_REVOKED');}};
 const bindings={async consumeInvocation(v,t,signal){flags.consumeCalls++;if(receipts.has(v.jti))throw Error('PRIVATE_REPLAY');const a={ticket:{invocationId:v.jti,registration:{...reg},binding,authenticatedContextId:randomUUID(),authenticatedEpoch:randomUUID(),...t,actions:[...t.actions],learnerId,sessionId,accessExpiresAt:now+60000,sessionExpiresAt:now+60000,issuedAt:Date.now(),expiresAt:Date.now()+10000},delegationId:randomUUID(),delegationVersion:1};receipts.set(v.jti,a);if(flags.holdConsume)await flags.holdConsume;signal.throwIfAborted();return flags.mutate?flags.mutate(a):a;},
  async readCustody(a,signal){flags.custodyCalls++;if(flags.holdCustody)await flags.holdCustody;signal.throwIfAborted();const t=a.ticket;return{binding:t.binding,authenticatedContextId:t.authenticatedContextId,authenticatedEpoch:t.authenticatedEpoch,learnerId:t.learnerId,sessionId:t.sessionId,state:flags.custody?'ENABLED':'DISABLED',accessToken:'SYNTHETIC_SERVER_ONLY',accessExpiresAt:t.accessExpiresAt,sessionExpiresAt:t.sessionExpiresAt};},
  readLocalControl(){return control;},assertIndependentCurrent(c){if(!flags.restore||c.restoreEpoch!==epoch||c.revision!==control.revision)throw Error('PRIVATE_CONTROL');},
  requireCurrent(a,action){if(flags.resource!=='PRESENT')throw new HttpException({code:flags.resource==='FOREIGN'?'NOT_FOUND':'FORBIDDEN'},flags.resource==='FOREIGN'?404:403);if(!a.ticket.actions.includes(action))throw Error('PRIVATE_ACTION');}};
 const options={registration,owner,bindings,maxInFlight:1,maxRetained:8},settings={authorityId:control.authorityId,maxControlAgeMs:30000,maxInFlight:1,maxRetained:8};
 return{env,registration,reg,target,binding,control,learnerId,sessionId,owner,bindings,options,settings,flags,receipts,revokedKids,token,
  request(value=token(),t=target){return{method:t.method,url:t.path,rawHeaders:['Authorization','Bearer '+value]};}};
}
module.exports={fixture};
