import { ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { crewMigrationPlan } from './crew-migrations';

// Exact columns for CrewAssociationStore.lookup and verifier replay INSERT.
// SQL generation/provisioning is operator-owned; this module never GRANTs.
export const CREW_LOOKUP_COLUMNS=Object.freeze({
  contract_crew_control:['id','enabled','owner_epoch','retained_limit','retained_operations','decision_limit'],
  contract_crew_operation:['caller_issuer','caller_subject','caller_audience','caller_scope','operation_id','work','publisher_id','owner_epoch'],
  contract_crew_decision:['caller_issuer','caller_subject','caller_audience','caller_scope','operation_id','revision','state','receipt_id','receipt'],
  contract_crew_owner_association:['caller_issuer','caller_subject','caller_audience','caller_scope','operation_id','command','assignment_id','contract_id','assignment_token','accepted_contract_token','contract_owner_epoch'],
  contract_crew_schema_migration:['name','checksum'],
} as const);
const triggers=Object.freeze(['contract_crew_association_snapshot','contract_crew_revision_immutable','contract_crew_association_immutable',
  'contract_crew_operation_capacity','contract_crew_operation_immutable','contract_crew_decision_immutable','contract_crew_revision_snapshot','contract_crew_association_guard','contract_crew_decision_guard']);
export type CrewPrivilegeReport=Readonly<{kind:'LOCAL_QUERY_EVIDENCE_ONLY';role:string;purpose:'LOOKUP'|'REPLAY';ownerEpoch:string;durationMs:number}>;
const unavailable=()=>new ServiceUnavailableException({code:'DOMAIN_UNAVAILABLE'});
function current(run:(e?:CrewPrivilegeReport)=>void,e?:CrewPrivilegeReport){const result:unknown=run(e);if(result!==undefined){if(typeof(result as {then?:unknown})?.then==='function')void Promise.resolve(result).catch(()=>{});throw unavailable();}}

// Bounded audit, not an environment unlock. External restore/registration
// authority must be independently supplied; there is no default accepting one.
export async function verifyCrewQueryPrivileges(pool:Pool,purpose:'LOOKUP'|'REPLAY',ownerEpoch:string,
  assertExternalCurrent:(report?:CrewPrivilegeReport)=>void,timeoutMs=800):Promise<CrewPrivilegeReport>{
  if(!['LOOKUP','REPLAY'].includes(purpose)||! /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ownerEpoch)||typeof assertExternalCurrent!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>800)throw unavailable();
  const start=performance.now();let timedOut=false;
  const operation=(async()=>{current(assertExternalCurrent);const c=await pool.connect();let began=false,discard=false;
    try{
      if(timedOut)throw unavailable();await c.query('BEGIN READ ONLY');began=true;
      await c.query("SELECT set_config('statement_timeout','150ms',true),set_config('lock_timeout','100ms',true)");
      const r=(await c.query(`SELECT current_user AS role,current_schema() AS schema,current_setting('session_replication_role') AS mode,
        r.rolsuper,r.rolinherit,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,r.rolcanlogin,
        has_database_privilege(current_user,current_database(),'CREATE') AS db_create,
        has_database_privilege(current_user,current_database(),'TEMP') AS db_temp,
        has_schema_privilege(current_user,current_schema(),'CREATE') AS schema_create,
        EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid) AS membership,
        EXISTS(SELECT FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND t.relowner=r.oid) AS owns_relation,
        EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=current_schema() AND (p.proowner=r.oid OR has_function_privilege(current_user,p.oid,'EXECUTE'))) AS function_access
        FROM pg_roles r WHERE r.rolname=current_user`)).rows[0];
      if(!r||r.mode!=='origin'||!r.rolcanlogin||['rolsuper','rolinherit','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls','db_create','db_temp','schema_create','membership','owns_relation','function_access'].some(k=>r[k]!==false))throw unavailable();
      const cols=(await c.query(`SELECT t.relname,a.attname,
        has_column_privilege(current_user,t.oid,a.attnum,'SELECT') AS s,
        has_column_privilege(current_user,t.oid,a.attnum,'INSERT') AS i,
        has_column_privilege(current_user,t.oid,a.attnum,'UPDATE') AS u,
        has_column_privilege(current_user,t.oid,a.attnum,'SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,REFERENCES') AS delegation,
        has_table_privilege(current_user,t.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER') AS other
        FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
        WHERE n.nspname=current_schema() AND t.relkind IN ('r','p')`)).rows;
      const selectMap:Readonly<Record<string,readonly string[]>>=purpose==='LOOKUP'?CREW_LOOKUP_COLUMNS:{};
      for(const row of cols){const allowedSelect=selectMap[row.relname]?.includes(row.attname)??false;
        const allowedInsert=purpose==='REPLAY'&&row.relname==='contract_service_assertion_replay'&&['issuer','jti','expires_at'].includes(row.attname);
        if(row.s!==allowedSelect||row.i!==allowedInsert||row.u||row.other||row.delegation)throw unavailable();}
      if(purpose==='LOOKUP'){
        for(const [table,names] of Object.entries(CREW_LOOKUP_COLUMNS))for(const name of names)if(!cols.some(r=>r.relname===table&&r.attname===name&&r.s))throw unavailable();
        const ledger=(await c.query('SELECT name,checksum FROM contract_crew_schema_migration ORDER BY name')).rows,plan=crewMigrationPlan();
        if(ledger.length!==plan.length||ledger.some((x,i)=>x.name!==plan[i].name||x.checksum!==plan[i].checksum))throw unavailable();
        const ts=(await c.query(`SELECT t.tgname,t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND NOT t.tgisinternal`)).rows;
        if(triggers.some(name=>!ts.some(t=>t.tgname===name&&['O','A'].includes(t.tgenabled))))throw unavailable();
        const control=(await c.query('SELECT enabled,owner_epoch,retained_limit,retained_operations,decision_limit FROM contract_crew_control WHERE id=true')).rows[0];
        if(!control?.enabled||control.owner_epoch!==ownerEpoch||control.retained_limit<1||control.decision_limit<1||control.retained_operations>control.retained_limit)throw unavailable();
      }else if(!['issuer','jti','expires_at'].every(name=>cols.some(r=>r.relname==='contract_service_assertion_replay'&&r.attname===name&&r.i)))throw unavailable();
      if(timedOut||performance.now()-start>=timeoutMs)throw unavailable();current(assertExternalCurrent);
      await c.query('ROLLBACK');began=false;
      const report=Object.freeze({kind:'LOCAL_QUERY_EVIDENCE_ONLY' as const,role:r.role as string,purpose,ownerEpoch,durationMs:performance.now()-start});
      current(assertExternalCurrent,report);return report;
    }catch{if(began)await c.query('ROLLBACK').catch(()=>{discard=true;});throw unavailable();}finally{c.release(discard);}
  })();
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{const report=await Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>{timedOut=true;reject(unavailable());},timeoutMs);})]);current(assertExternalCurrent,report);return report;}
  finally{if(timer)clearTimeout(timer);void operation.catch(()=>{});}
}

// One aggregate 800ms preflight horizon, not 800ms per pool. Still no activation.
export async function verifyCrewReceiverProvisioning(lookup:Pool,replay:Pool,ownerEpoch:string,
  assertExternalCurrent:(report?:CrewPrivilegeReport)=>void){
  const end=performance.now()+800;
  const remaining=()=>{const ms=Math.floor(end-performance.now());if(ms<1)throw unavailable();return ms;};
  const read=await verifyCrewQueryPrivileges(lookup,'LOOKUP',ownerEpoch,assertExternalCurrent,remaining());
  const proof=await verifyCrewQueryPrivileges(replay,'REPLAY',ownerEpoch,assertExternalCurrent,remaining());
  if(read.role===proof.role||performance.now()>=end)throw unavailable();
  current(assertExternalCurrent,read);current(assertExternalCurrent,proof);
  return Object.freeze({kind:'LOCAL_QUERY_EVIDENCE_ONLY' as const,lookup:read,replay:proof});
}
