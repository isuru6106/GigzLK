import { dashboardJson } from "./dashboard-records.ts";
export class AccountViewError extends Error {
  readonly status:number;
  constructor(status = 503) { super("Account view unavailable"); this.status=status; }
}
export type ProfileKind = "WORKER" | "PUBLISHER";
export type ProfileInput = Readonly<{expectedRevision:number;displayName:string;biography:string;state:"ACTIVE"|"WITHDRAWN";discoverable:boolean}>;
export type OwnProfile = Omit<ProfileInput,"expectedRevision"> & Readonly<{kind:ProfileKind;revision:number;updatedAt:string}>;
export type ContractView = Readonly<{reference:string;state:"CONTRACT_ACCEPTED";revision:number;acceptedContractRevision:number}>;
export type ContractPage = Readonly<{items:ContractView[];nextCursor:string|null}>;
export const opaqueContractReference = (v:unknown):v is string => typeof v==='string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(v);
export const profileKind = (v:unknown):ProfileKind => {if(v!=='WORKER'&&v!=='PUBLISHER')throw new AccountViewError(400);return v;};
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new AccountViewError();return v as Record<string,unknown>;};
const exact=(v:Record<string,unknown>,keys:string[])=>{if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw new AccountViewError();};
const integer=(v:unknown,min=1,max=2147483647)=>{if(typeof v!=='number'||!Number.isInteger(v)||v<min||v>max)throw new AccountViewError();return v;};
const text=(v:unknown,max:number,empty=false)=>{if(typeof v!=='string'||!v.isWellFormed()||v.includes('\0')||v.length>max||(!empty&&!v.trim()))throw new AccountViewError();return v.trim();};
export function profileInput(value:unknown):ProfileInput {
  try {
    const v=object(value);exact(v,['expectedRevision','displayName','biography','state','discoverable']);
    if(!['ACTIVE','WITHDRAWN'].includes(String(v.state))||typeof v.discoverable!=='boolean'||(v.state==='WITHDRAWN'&&v.discoverable))throw new AccountViewError();
    return Object.freeze({expectedRevision:integer(v.expectedRevision,0,2147483646),displayName:text(v.displayName,100),biography:text(v.biography,2000,true),state:v.state as ProfileInput['state'],discoverable:v.discoverable});
  }catch{throw new AccountViewError(400);}
}
export function ownProfile(value:unknown,kind:ProfileKind,native=false):OwnProfile {
  const v=object(value);
  if(!native)exact(v,['kind','displayName','biography','state','discoverable','revision','updatedAt']);
  let fields:ProfileInput;
  try{fields=profileInput({expectedRevision:0,displayName:v.displayName,biography:v.biography,state:v.state,discoverable:v.discoverable});}catch{throw new AccountViewError();}
  if(v.kind!==kind||typeof v.updatedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.updatedAt)||!Number.isFinite(Date.parse(v.updatedAt))||new Date(v.updatedAt).toISOString()!==v.updatedAt)throw new AccountViewError();
  return Object.freeze({kind,displayName:fields.displayName,biography:fields.biography,state:fields.state,discoverable:fields.discoverable,revision:integer(v.revision),updatedAt:v.updatedAt});
}
export function contractView(value:unknown,native=false):ContractView {
  const v=object(value);if(!native)exact(v,['reference','state','revision','acceptedContractRevision']);
  if(!opaqueContractReference(v.reference)||v.state!=='CONTRACT_ACCEPTED')throw new AccountViewError();
  return Object.freeze({reference:v.reference,state:'CONTRACT_ACCEPTED',revision:integer(v.revision),acceptedContractRevision:integer(v.acceptedContractRevision)});
}
export function contractPage(value:unknown,limit:number,native=false):ContractPage {
  const v=object(value);exact(v,['items','nextCursor']);
  if(!Array.isArray(v.items)||v.items.length>limit||!(v.nextCursor===null||opaqueContractReference(v.nextCursor)))throw new AccountViewError();
  const items=v.items.map(row=>contractView(row,native));
  if(new Set(items.map(row=>row.reference)).size!==items.length||(v.nextCursor!==null&&items.length!==limit))throw new AccountViewError();
  return Object.freeze({items,nextCursor:v.nextCursor as string|null});
}
export const accountViewMessages:Record<number,string>={
  400:'Check the profile fields or record selection (INVALID_REQUEST).',
  401:'Your session is no longer available. Sign in again (SESSION_INVALID).',
  403:'You do not have permission for this action (FORBIDDEN).',
  404:'Record unavailable or access not permitted (NOT_FOUND).',
  409:'The profile changed. Reload it before editing again (CONFLICT).',
  503:'Service unavailable or recovery pending (AUTH_UNAVAILABLE). No success is confirmed.',
};
export async function accountViewRequest(path:string,signal:AbortSignal,input?:ProfileInput,beforeMutation?:()=>void):Promise<unknown> {
  const controller=new AbortController(),combined=AbortSignal.any([signal,controller.signal]);
  const timer=setTimeout(()=>controller.abort(),5000);
  const work=async()=>{
    combined.throwIfAborted();
    const options={credentials:'same-origin' as const,cache:'no-store' as const,redirect:'error' as const,signal:combined};
    let csrf:string|undefined;
    if(input){
      const context=await fetch('/api/v1/client-context',options);
      if(context.status!==200)throw new AccountViewError([401,403].includes(context.status)?context.status:503);
      const value=object(await dashboardJson(context,combined));exact(value,['csrfToken']);
      if(typeof value.csrfToken!=='string'||!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value.csrfToken))throw new AccountViewError();
      csrf=value.csrfToken;
    }
    combined.throwIfAborted();
    if(input)beforeMutation?.();
    const response=await fetch(path,{...options,method:input?'PUT':'GET',headers:{accept:'application/json',...(csrf?{'x-csrf-token':csrf,'content-type':'application/json'}:{})},...(input?{body:JSON.stringify(input)}:{})});
    if(response.status!==200)throw new AccountViewError([400,401,403,404,409].includes(response.status)?response.status:503);
    return dashboardJson(response,combined);
  };
  try{return await Promise.race([work(),new Promise<never>((_,reject)=>combined.addEventListener('abort',()=>reject(new AccountViewError()),{once:true}))]);}
  catch(error){throw error instanceof AccountViewError?error:new AccountViewError();}
  finally{clearTimeout(timer);controller.abort();}
}
