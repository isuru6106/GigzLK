import 'server-only';
import {strictJson} from '../../../../packages/bff/service-contracts.ts';
import {profileFacts,type MarketplaceProfileFacts} from '../../../../packages/bff/marketplace-profile-facts.ts';
export interface MarketplaceProfileFactsPort {assertCurrent():void;read(accountId:string,signal:AbortSignal):Promise<MarketplaceProfileFacts>}
export function createUserProfileFactsClient(options:Readonly<{origin:string;assertion(signal:AbortSignal):Promise<string>;assertCurrent():void}>):MarketplaceProfileFactsPort {
  const o=Object.freeze({...options}),url=new URL(o.origin);
  if(url.origin!==o.origin||url.username||url.password||(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))||typeof o.assertion!=='function'||typeof o.assertCurrent!=='function')throw Error('Profile authority unavailable');
  const issue=o.assertion.bind(o),check=o.assertCurrent.bind(o);
  const current=()=>{try{const v:unknown=check();if(v!==undefined){if(typeof (v as {then?:unknown})?.then==='function')void Promise.resolve(v).catch(()=>{});throw Error();}}catch{throw Error('Profile authority unavailable');}};
  let inFlight=0;
  return Object.freeze({assertCurrent:current,async read(accountId:string,outer:AbortSignal){
    current();if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(accountId)||outer.aborted||inFlight>=4)throw Error('Profile authority unavailable');
    const controller=new AbortController(),signal=AbortSignal.any([outer,controller.signal]),timer=setTimeout(()=>controller.abort(),1500);inFlight++;
    const work=(async()=>{const profiles=[];for(const kind of ['WORKER','PUBLISHER'] as const){signal.throwIfAborted();current();const token=await issue(signal);signal.throwIfAborted();current();if(token.length>4096||!/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+$/.test(token))throw Error();
      const res=await fetch(o.origin+'/internal/v1/users/eligibility',{method:'POST',redirect:'error',signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Accept-Encoding':'identity','Cache-Control':'no-store'},body:JSON.stringify({accountId,kind})});
      if(res.status!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??'')||!(res.headers.get('cache-control')??'').split(',').some(x=>x.trim().toLowerCase()==='no-store')||(res.headers.get('content-encoding')??'identity')!=='identity')throw Error();
      const reader=res.body?.getReader();if(!reader)throw Error();const chunks:Uint8Array[]=[];let size=0;
      try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>4096)throw Error();chunks.push(part.value);}}finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
      signal.throwIfAborted();current();const value=strictJson(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!=='accountId,eligible,kind,revision')throw Error();const v=value as Record<string,unknown>;
      if(v.accountId!==accountId||v.kind!==kind||typeof v.eligible!=='boolean'||!(v.revision===null||(typeof v.revision==='number'&&Number.isSafeInteger(v.revision)&&v.revision>=1&&v.revision<=2147483647))||(v.eligible&&v.revision===null))throw Error();
      if(v.eligible)profiles.push({kind,revision:v.revision as number});
    }return profileFacts({version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles});})();
    void work.then(()=>{inFlight--;},()=>{inFlight--;});
    try{return await new Promise<MarketplaceProfileFacts>((resolve,reject)=>{const stop=()=>reject(Error('Profile authority unavailable'));work.then(v=>{signal.removeEventListener('abort',stop);resolve(v);},()=>{signal.removeEventListener('abort',stop);stop();});if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});}finally{clearTimeout(timer);controller.abort();}
  }});
}
