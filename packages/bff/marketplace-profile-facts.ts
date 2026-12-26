// Browser-safe User profile facts; not resource permissions or an Admin grant.
export type MarketplaceProfileFact = Readonly<{kind:'WORKER'|'PUBLISHER';revision:number}>;
export type MarketplaceProfileFacts = Readonly<{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1';profiles:readonly MarketplaceProfileFact[]}>;
export function profileFacts(value:unknown):MarketplaceProfileFacts {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!=='profiles,version')throw Error('Invalid profile facts');
  const v=value as Record<string,unknown>;if(v.version!=='GIGZLK_MARKETPLACE_PROFILE_FACTS_V1'||!Array.isArray(v.profiles)||v.profiles.length>2)throw Error('Invalid profile facts');
  const seen=new Set<string>();const profiles=v.profiles.map((item:unknown)=>{
    if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).sort().join()!=='kind,revision')throw Error('Invalid profile facts');
    const p=item as Record<string,unknown>;if((p.kind!=='WORKER'&&p.kind!=='PUBLISHER')||seen.has(p.kind)||typeof p.revision!=='number'||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>2147483647)throw Error('Invalid profile facts');
    seen.add(p.kind);return Object.freeze({kind:p.kind,revision:p.revision});
  });return Object.freeze({version:v.version,profiles:Object.freeze(profiles)});
}
export function authenticatedSessionFacts(value:unknown):MarketplaceProfileFacts|null {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid session');
  const v=value as Record<string,unknown>,keys=Object.keys(v).sort().join();
  if(v.code!=='AUTHENTICATED'||!['code','code,profileFacts'].includes(keys))throw Error('Invalid session');
  return keys==='code'?null:profileFacts(v.profileFacts);
}
