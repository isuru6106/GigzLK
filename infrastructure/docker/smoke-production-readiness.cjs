// Disposable validation only; never use this fixture to provision a real environment.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),https=require('node:https'),cp=require('node:child_process'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),docker=process.env.DOCKER_BIN||'docker',openssl=process.env.OPENSSL_BIN||'openssl';
const id='gigzlk-readiness-'+crypto.randomBytes(5).toString('hex'),temp=fs.mkdtempSync(path.join(os.tmpdir(),id+'-'));
const file=path.join(temp,'compose.json'),base=JSON.parse(fs.readFileSync(path.join(__dirname,'compose.production-readiness.yaml')));
const images={learning:id+'-learning',auth:id+'-auth',builder:id+'-auth-build'},password=crypto.randomBytes(24).toString('hex');
const env={...process.env,POSTGRES_IMAGE:'pgvector/pgvector:0.8.7-pg17-bookworm',REDIS_IMAGE:'redis:7.4-bookworm',AUTH_IMAGE:images.auth,LEARNING_IMAGE:images.learning,NGINX_IMAGE:'nginx:1.29-alpine',PROMETHEUS_IMAGE:process.env.SMOKE_PROMETHEUS_IMAGE||'prom/prometheus:latest',GRAFANA_IMAGE:process.env.SMOKE_GRAFANA_IMAGE||'grafana/grafana:latest',INGRESS_BIND:'127.0.0.1',INGRESS_TLS_PORT:'0'};
const run=(args,options={})=>{const r=cp.spawnSync(docker,args,{encoding:'utf8',timeout:600000,maxBuffer:32*1024*1024,env,...options});if(r.status!==0){fs.writeFileSync(path.join(temp,'failure.log'),(r.stdout||'')+(r.stderr||''));throw Error('Docker verification failed: '+args.slice(0,3).join(' ')+'\n'+((r.stderr||r.stdout||'').slice(-2500).split(password).join('[redacted]').replace(/https?:\/\/[^\s"']+/g,value=>{try{const url=new URL(value);return url.origin+url.pathname;}catch{return '[redacted URL]';}})));}return r.stdout.trim();};
const compose=(args)=>run(['compose','--project-name',id,'-f',file,...args]);
const secret=(name,value)=>{const f=path.join(temp,name);fs.writeFileSync(f,value,{mode:0o600});return f;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let created=false;
(async()=>{try{
 console.log('Building isolated Learning and current Auth images');
 run(['build','-t',images.learning,path.join(root,'services/learning')]);
 if(process.env.SMOKE_CACHED_AUTH_IMAGE&&process.env.SMOKE_CACHED_AUTH_MIGRATOR_IMAGE){
  run(['tag',process.env.SMOKE_CACHED_AUTH_IMAGE,images.auth]);run(['tag',process.env.SMOKE_CACHED_AUTH_MIGRATOR_IMAGE,images.builder]);
  console.log('EXPLICIT CACHED AUTH FIXTURE: current Auth Dockerfile build is NOT verified');
 }else{
  run(['build','--target','build','-t',images.builder,path.join(root,'services/auth')]);
  run(['build','--target','runtime','-t',images.auth,path.join(root,'services/auth')]);
 }

 for(const [key,value]of Object.entries({POSTGRES_ADMIN_PASSWORD_FILE:password,REDIS_PASSWORD_FILE:password,GRAFANA_ADMIN_PASSWORD_FILE:password,GRAFANA_SECRET_KEY_FILE:crypto.randomBytes(32).toString('hex'),AUTH_RUNTIME_DATABASE_URL_FILE:'postgresql://auth_runtime:'+password+'@postgres:5432/gigzlk_auth',LEARNING_RUNTIME_DATABASE_URL_FILE:'postgresql://gigzlk_learning_read_runtime:'+password+'@postgres:5432/gigzlk_learning',AUTH_ASSERTION_KEYS_FILE:JSON.stringify([{issuer:'urn:gigzlk:local:service:learning',subject:'urn:gigzlk:local:service:learning',audience:'urn:gigzlk:local:auth',keys:[{kid:'fixture-only',pem:crypto.generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'pem'})}]}])}))env[key]=secret(key,value);
 const key=path.join(temp,'tls.key'),cert=path.join(temp,'tls.crt');
 const certificate=cp.spawnSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'],{encoding:'utf8'});assert.equal(certificate.status,0,'temporary certificate generation');fs.chmodSync(key,0o444); // enclosing host temp directory is private; mounted secret readable by non-root Nginx
 env.TLS_CERTIFICATE_FILE=cert;env.TLS_PRIVATE_KEY_FILE=key;
 for(const service of Object.values(base.services))for(const mount of service.volumes||[])if(typeof mount==='object')mount.source=path.resolve(__dirname,mount.source);
 fs.writeFileSync(file,JSON.stringify(base));
 compose(['--profile','observability','config','--quiet']);console.log('Compose syntax/config PASS');
 created=true;compose(['up','-d','--wait','--wait-timeout','120','postgres','redis']);
 const pg=compose(['ps','-q','postgres']);
 const sql=(database,text)=>run(['exec','-i',pg,'psql','-X','-v','ON_ERROR_STOP=1','-U','gigzlk_admin','-d',database],{input:text});
 sql('postgres',"CREATE DATABASE gigzlk_auth; CREATE DATABASE gigzlk_learning; CREATE ROLE auth_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'; CREATE ROLE gigzlk_learning_read_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"';");
 run(['run','--rm','--name',id+'-migrate','--network',id+'_data','-e','DATABASE_URL=postgresql://gigzlk_admin:'+password+'@postgres:5432/gigzlk_auth','--mount','type=bind,source='+path.join(root,'services/auth/prisma')+',target=/app/prisma,readonly','--mount','type=bind,source='+path.join(root,'services/auth/prisma.config.ts')+',target=/app/prisma.config.ts,readonly',images.builder,'./node_modules/.bin/prisma','migrate','deploy']);
 sql('gigzlk_auth','GRANT USAGE ON SCHEMA public TO auth_runtime; GRANT SELECT ON "Account" TO auth_runtime;');
 for(const name of ['001_catalog.sql','002_progress.sql','003_assessments.sql','004_badges_media.sql','005_read_locks.sql'])sql('gigzlk_learning',fs.readFileSync(path.join(root,'services/learning/migrations',name),'utf8'));
 compose([...(process.env.SMOKE_SKIP_MONITORING==='1'?[]:['--profile','observability']),'up','-d','--wait','--wait-timeout','180']);console.log('All container health checks PASS');
 const learning=compose(['ps','-q','learning']);
 const probe=async pathname=>JSON.parse(run(['exec',learning,'node','-e',"fetch('http://127.0.0.1:3013"+pathname+"').then(async r=>console.log(JSON.stringify({status:r.status,body:await r.text()})))"]));
 run(['exec',learning,'node','-e',"require('reflect-metadata');const{Pool}=require('pg');const p=new Pool({connectionString:require('fs').readFileSync('/run/secrets/learning_database_url','utf8').trim()});require('./dist/read-host').requireLearningReadRole(p).then(()=>p.query('UPDATE learning_course SET title=title').then(()=>{process.exitCode=1},e=>{if(e.code!=='42501')process.exitCode=1})).catch(()=>{process.exitCode=1}).finally(()=>p.end())"]);
 assert.equal((await probe('/health')).status,200);assert.equal((await probe('/ready')).status,200);assert.equal((await probe('/api/v1/learning/courses/12345678-1234-1234-1234-123456789abc')).status,503);assert.ok((await probe('/metrics')).body.includes('gigzlk_db_pool_total'));
 for(const name of ['auth','learning']){const container=compose(['ps','-q',name]);assert.equal(run(['exec',container,'node','-e','console.log(process.getuid())']),'1000');assert.equal(JSON.parse(run(['inspect',container]))[0].HostConfig.ReadonlyRootfs,true);}
 const ingress=compose(['ps','-q','ingress']);run(['exec',ingress,'nginx','-t']);
 const hostPort=compose(['port','ingress','8443']).split(':').at(-1);
 const tls=pathname=>new Promise((resolve,reject)=>{const r=https.get({hostname:'127.0.0.1',port:hostPort,path:pathname,servername:'localhost',ca:fs.readFileSync(cert)},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});r.on('error',reject);});
 assert.equal(await tls('/health'),200);assert.equal(await tls('/ready'),503);for(const p of ['/internal/v1/auth/login','/metrics','/health/ready','/.well-known/jwks.json'])assert.equal(await tls(p),404);assert.equal(await tls('/api/v1/learning/courses/12345678-1234-1234-1234-123456789abc'),503);console.log('Verified TLS, internal-path denial, disabled business routes PASS');
 if(process.env.SMOKE_SKIP_MONITORING==='1'){console.log('MONITORING RUNTIME NOT RUN: explicit fixture limit');return;}
 const prometheus=compose(['ps','-q','prometheus']);run(['exec',prometheus,'promtool','check','config','/etc/prometheus/prometheus.yml']);
 let scraped=false;for(let i=0;i<25;i++){const value=run(['exec',prometheus,'wget','-qO-','http://127.0.0.1:9090/api/v1/query?query=up']);if(JSON.parse(value).data.result.some(r=>r.metric.job==='learning'&&r.value[1]==='1')){scraped=true;break;}await sleep(1000);}assert.ok(scraped,'real Prometheus Learning scrape');console.log('Prometheus rules/config and live scrape, Grafana health PASS');
 console.log('SMOKE PASS (disposable fixtures only, no activation)');
 }finally{
  if(created)try{compose(['--profile','observability','down','--volumes','--remove-orphans']);}catch{process.exitCode=1;console.error('Cleanup needs operator attention for owned project '+id);}
  for(const name of [id+'-migrate'])cp.spawnSync(docker,['rm','-f',name],{stdio:'ignore'});
  for(const image of Object.values(images))cp.spawnSync(docker,['image','rm',image],{stdio:'ignore'});
  fs.rmSync(temp,{recursive:true,force:true});
 }
})().catch(error=>{console.error(error.message);console.error('SMOKE FAIL; only fixture-owned resources were targeted.');process.exitCode=1;});
