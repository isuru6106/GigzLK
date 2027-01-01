"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SessionStatus, useSession } from "./session-provider";
import { AccountViewError, accountViewMessages, accountViewRequest, profileInput, ownProfile, contractPage, contractView, type OwnProfile, type ProfileKind, type ContractPage, type ContractView } from "../lib/account-views";

function errorMessage(error:unknown){return accountViewMessages[error instanceof AccountViewError?error.status:503]??accountViewMessages[503];}
function ProfileEditor(){
  const [kind,setKind]=useState<ProfileKind>('WORKER'),[profile,setProfile]=useState<OwnProfile>(),[busy,setBusy]=useState(false),[error,setError]=useState<string>(),[empty,setEmpty]=useState(false),[locked,setLocked]=useState(false);
  const serial=useRef(0),active=useRef<AbortController|undefined>(undefined),pending=useRef(false);
  useEffect(()=>()=>{serial.current++;active.current?.abort();},[]);
  const key='gigzlk.profile.pending.v1:'+kind;
  function cancel(){serial.current++;active.current?.abort();pending.current=false;setBusy(false);setProfile(undefined);setEmpty(false);setError(undefined);setLocked(false);}
  async function load(){
    if(pending.current)return;pending.current=true;
    const version=++serial.current,controller=new AbortController();active.current=controller;
    setBusy(true);setError(undefined);setEmpty(false);setProfile(undefined);
    try{
      setLocked(sessionStorage.getItem(key)==='pending');
      const value=ownProfile(await accountViewRequest('/api/v1/me/profiles/'+kind,controller.signal),kind);
      if(serial.current===version&&!controller.signal.aborted)setProfile(value);
    }catch(error){if(serial.current===version){setError(errorMessage(error));setEmpty(error instanceof AccountViewError&&error.status===404);}}
    finally{if(serial.current===version){pending.current=false;setBusy(false);}}
  }
  async function save(form:HTMLFormElement){
    if(pending.current||locked)return;
    let input:ReturnType<typeof profileInput>;
    try{
      if(sessionStorage.getItem(key)==='pending'){setLocked(true);return;}
      const data=new FormData(form);
      input=profileInput({expectedRevision:profile?.revision??0,displayName:String(data.get('displayName')??''),biography:String(data.get('biography')??''),state:data.get('state'),discoverable:data.get('discoverable')==='on'});
    }catch(error){setError(errorMessage(error));return;}
    pending.current=true;const version=++serial.current,controller=new AbortController();active.current=controller;setBusy(true);setError(undefined);
    try{
      const value=ownProfile(await accountViewRequest('/api/v1/me/profiles/'+kind,controller.signal,input,()=>{sessionStorage.setItem(key,'pending');if(serial.current===version)setLocked(true);}),kind);
      if(serial.current!==version||controller.signal.aborted)return;
      sessionStorage.removeItem(key);setLocked(false);setProfile(value);setEmpty(false);
    }catch(error){if(serial.current===version){setError(errorMessage(error));setProfile(undefined);setEmpty(false);}}
    finally{if(serial.current===version){pending.current=false;setBusy(false);}}
  }
  return <section className="stack" aria-label="Own profile" aria-busy={busy}>
    <p>Profile kind and revision are metadata, not permissions for other records.</p>
    <label className="field">Profile kind<select value={kind} disabled={busy&&locked} onChange={e=>{cancel();setKind(e.target.value as ProfileKind);}}><option value="WORKER">Worker</option><option value="PUBLISHER">Publisher</option></select></label>
    <button className="button" disabled={busy} onClick={()=>void load()}>Load own profile</button>
    {busy&&<p role="status">Checking current profile…</p>}
    {error&&<p role="status">{error}</p>}
    {empty&&<p>No profile could be displayed. It may be absent or undisclosable. Creation still requires independent owner permission.</p>}
    {locked&&<p role="status">Original profile update recovery pending. Do not submit again; a read does not clear this restriction.</p>}
    {(profile||empty)&&<form key={kind+':'+(profile?.revision??0)} className="card stack" onSubmit={e=>{e.preventDefault();void save(e.currentTarget);}}>
      {profile&&<p>{profile.state} · Revision {profile.revision}</p>}
      <label className="field">Display name<input name="displayName" required maxLength={100} defaultValue={profile?.displayName??''} disabled={busy||locked}/></label>
      <label className="field">Biography<textarea name="biography" maxLength={2000} defaultValue={profile?.biography??''} disabled={busy||locked}/></label>
      <label className="field">Profile state<select name="state" defaultValue={profile?.state??'ACTIVE'} disabled={busy||locked}><option value="ACTIVE">Active</option><option value="WITHDRAWN">Withdrawn</option></select></label>
      <label><input type="checkbox" name="discoverable" defaultChecked={profile?.discoverable??false} disabled={busy||locked}/>Discoverable</label>
      <button className="button" disabled={busy||locked}>{profile?'Save own profile':'Create own profile'}</button>
    </form>}
  </section>;
}
function ContractsReader(){
  const [page,setPage]=useState<ContractPage>(),[detail,setDetail]=useState<ContractView>(),[busy,setBusy]=useState(false),[error,setError]=useState<string>(),[after,setAfter]=useState<string|undefined>(),[selected,setSelected]=useState<string|undefined>();
  const serial=useRef(0),active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>{serial.current++;active.current?.abort();},[]);
  async function read(reference?:string,cursor?:string){
    active.current?.abort();const version=++serial.current,controller=new AbortController();active.current=controller;
    setPage(undefined);setDetail(undefined);setError(undefined);setBusy(true);setSelected(reference);if(!reference)setAfter(cursor);
    try{
      const value=await accountViewRequest('/api/v1/me/contracts'+(reference?'/'+reference:'?'+new URLSearchParams({limit:'20',...(cursor?{after:cursor}:{})})),controller.signal);
      const parsed=reference?contractView(value):contractPage(value,20);
      if(reference&&(parsed as ContractView).reference!==reference)throw new AccountViewError();
      if(serial.current!==version||controller.signal.aborted)return;
      if(reference)setDetail(parsed as ContractView);else setPage(parsed as ContractPage);
    }catch(error){if(serial.current===version)setError(errorMessage(error));}
    finally{if(serial.current===version)setBusy(false);}
  }
  return <section className="stack" aria-label="Own contracts" aria-busy={busy}>
    <p>Read-only accepted Contract facts. Acceptance does not confirm funding, an active shift or completed work. The participant source remains unavailable until reviewed and configured.</p>
    <button className="button" disabled={busy} onClick={()=>void read()}>Load own contracts</button>
    {selected&&<button className="button secondary" onClick={()=>void read(undefined,after)}>Back to contracts</button>}
    {busy&&<p role="status">Checking current contracts…</p>}
    {error&&<p role="status">{error}</p>}
    {page&&<><p role="status">{page.items.length?'Authorized contracts in this page.':'No contracts in this authorized page.'}</p>{page.items.map((row,index)=><article className="card" key={row.reference}><h2>Contract {index+1}</h2><p>{row.state} · Revision {row.revision}</p><button className="button secondary" onClick={()=>void read(row.reference)}>View contract details</button></article>)}<button className="button secondary" disabled={!page.nextCursor||busy} onClick={()=>void read(undefined,page.nextCursor??undefined)}>Next contracts page</button></>}
    {detail&&<article className="card"><h2>Contract details</h2><p>{detail.state}</p><p>Revision {detail.revision} · Accepted revision {detail.acceptedContractRevision}</p></article>}
  </section>;
}
export function AccountViews({view}:{view:'profile'|'contracts'}){
  const {state}=useSession();
  return <div className="stack"><h1>{view==='profile'?'Your own profile':'Your contracts'}</h1><nav aria-label="Account views"><Link prefetch={false} href="/worker">Worker dashboard</Link>{' · '}<Link prefetch={false} href="/publisher">Publisher dashboard</Link>{' · '}<Link prefetch={false} href={view==='profile'?'/contracts':'/profile'}>{view==='profile'?'Contracts':'Own profile'}</Link></nav><SessionStatus/>{state==='authenticated'?(view==='profile'?<ProfileEditor/>:<ContractsReader/>):<p>Current verified session required. Protected records are hidden.</p>}</div>;
}
