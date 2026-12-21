// Validate resolved Compose JSON from stdin; never echo environment/secret paths.
const fs=require('node:fs');
function validate(c){
 if(!c||!c.services)throw Error('Resolved Compose services required');
 for(const [name,s]of Object.entries(c.services)){
  if(!/^.+@sha256:[a-f0-9]{64}$/.test(s.image??''))throw Error('Reviewed image digest required: '+name);
  if(!s.user||['0','root'].includes(String(s.user).split(':')[0])||s.read_only!==true||!(s.cap_drop??[]).includes('ALL')||!(s.security_opt??[]).includes('no-new-privileges:true')||!s.mem_limit||!s.cpus||!s.pids_limit||!s.healthcheck?.test||s.privileged===true||(s.cap_add??[]).length||s.network_mode==='host'||s.pid==='host')throw Error('Container hardening incomplete: '+name);
  if(name!=='ingress'&&(s.ports??[]).length)throw Error('Non-ingress published port: '+name);
 }
 if(c.networks?.data?.internal!==true||c.networks?.observability?.internal!==true)throw Error('Private networks required');
 if(c.services.learning?.environment?.LEARNING_RUNTIME_PROFILE!=='DISABLED'||c.services.auth?.environment?.CORE_SPINE_RUNTIME_PROFILE!=='DISABLED'||String(c.services.auth?.environment?.AUTH_PHASE3_ENABLED)!=='false')throw Error('Default-deny gates required');
 return true;
}
module.exports={validate};
if(require.main===module){try{validate(JSON.parse(fs.readFileSync(0,'utf8')));console.log('Readiness policy validation PASS');}catch(error){console.error(error.message);process.exitCode=1;}}
