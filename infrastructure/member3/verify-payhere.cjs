// Windows-only owned Payment verification. No shared .env or existing volumes.
const {spawn,spawnSync}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {writeFileSync,mkdirSync,existsSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {createServer}=require('node:net');
const {setTimeout:delay}=require('node:timers/promises');
const root=resolve(__dirname,'../..'),cwd=join(root,'services/payment');
const prefix='payhere-check-'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('hex'),owned=[];
const env={...process.env,POSTGRES_PASSWORD:password,NODE_ENV:'test'};
function docker(...args){const r=spawnSync('docker',args,{env,encoding:'utf8',timeout:60000,windowsHide:true});if(r.status!==0)throw Error('Owned Docker operation failed: '+args[0]);return r.stdout.trim();}
async function run(label,cmd,args,extra={}){const c=spawn(cmd,args,{cwd,env:{...env,...extra},windowsHide:true});let text='';c.stdout.on('data',b=>text+=b);c.stderr.on('data',b=>text+=b);const timer=setTimeout(()=>{spawnSync('taskkill',['/pid',String(c.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});},300000);const code=await new Promise((r,j)=>{c.once('error',j);c.once('close',r);});clearTimeout(timer);text=text.replaceAll(password,'[redacted]');writeFileSync(join(process.env.TEMP,'gigzlk-payhere-'+label+'.log'),text);console.log(label+': exit='+code);console.log(text.split(/\r?\n/).filter(l=>/Tests:|Test Suites:|error TS|error |Tests run:|passed|failed/i.test(l)).slice(-8).join('\n'));if(code!==0)throw Error(label+' failed; sanitized temporary log retained');}
async function port(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
let native;
(async()=>{try{
 if(process.argv.includes('--native-postgres')){
  const bin=process.env.PAYHERE_NATIVE_TEST_BIN;if(!bin || !existsSync(join(bin,'pg_ctl.exe')))throw Error('Explicit PostgreSQL 17 binary directory required');
  const dir=join(cwd,'build',prefix),data=join(dir,'pgdata'),pw=join(dir,'password.txt');mkdirSync(dir,{recursive:true});writeFileSync(pw,password,{flag:'wx'});
  const pgport=await port();
  const local=(exe,args)=>{const r=spawnSync(join(bin,exe),args,{env:{...env,PGPASSWORD:password},encoding:'utf8',timeout:60000,windowsHide:true});if(r.status!==0){writeFileSync(join(dir,'native-error.log'),((r.stdout??'')+'\n'+(r.stderr??'')).replaceAll(password,'[redacted]'));throw Error('Owned native PostgreSQL operation failed: '+exe);}};
  local('initdb.exe',['-D',data,'-U','fixture','--pwfile='+pw,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);
  local('pg_ctl.exe',['-D',data,'-l',join(dir,'postgres.log'),'-o','-h 127.0.0.1 -p '+pgport,'-w','start']);native={local,data};
  const {Client}=require(join(cwd,'node_modules/pg'));const admin=new Client({host:'127.0.0.1',port:pgport,user:'fixture',password,database:'postgres',connectionTimeoutMillis:3000});
  await admin.connect();try{await admin.query('CREATE DATABASE gigzlk_payment_test');}finally{await admin.end();}
  env.DATABASE_URL=`postgresql://fixture:${password}@127.0.0.1:${pgport}/gigzlk_payment_test`;
  console.log('Owned native PostgreSQL 17 fixture ready; no shared database used. Kafka is not included in this focused mode.');
 }else{
 const pg=prefix+'-pg';docker('run','-d','--name',pg,'-e','POSTGRES_PASSWORD','-e','POSTGRES_USER=fixture','-e','POSTGRES_DB=gigzlk_payment_test','-p','127.0.0.1::5432','postgres:17-bookworm');owned.push(pg);
 let ready=false;for(let i=0;i<45;i++){try{docker('exec',pg,'pg_isready','-U','fixture');ready=true;break;}catch{}await delay(1000);}if(!ready)throw Error('Owned PG not ready');
 const pgport=docker('port',pg,'5432/tcp').split(':').pop();env.DATABASE_URL=`postgresql://fixture:${password}@127.0.0.1:${pgport}/gigzlk_payment_test`;
 const kp=await port(),kafka=prefix+'-kafka';const config={CLUSTER_ID:'o7B8IiNhS2yOY5Pm98AwmQ',KAFKA_NODE_ID:'1',KAFKA_PROCESS_ROLES:'broker,controller',KAFKA_LISTENERS:'PLAINTEXT://:9092,CONTROLLER://:9093',KAFKA_ADVERTISED_LISTENERS:'PLAINTEXT://127.0.0.1:'+kp,KAFKA_LISTENER_SECURITY_PROTOCOL_MAP:'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',KAFKA_CONTROLLER_LISTENER_NAMES:'CONTROLLER',KAFKA_CONTROLLER_QUORUM_VOTERS:'1@localhost:9093',KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR:'1',KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR:'1',KAFKA_TRANSACTION_STATE_LOG_MIN_ISR:'1',KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS:'0',KAFKA_AUTO_CREATE_TOPICS_ENABLE:'false',KAFKA_HEAP_OPTS:'-Xms128m -Xmx256m'};
 docker('run','-d','--name',kafka,...Object.entries(config).flatMap(([k,v])=>['-e',k+'='+v]),'-p',`127.0.0.1:${kp}:9092`,'apache/kafka:4.3.1');owned.push(kafka);env.PAYMENT_TEST_KAFKA_BROKER='127.0.0.1:'+kp;
 const {Kafka,logLevel}=require(join(cwd,'node_modules/kafkajs'));ready=false;
 for(let i=0;i<60;i++){const a=new Kafka({clientId:'payhere-owned-ready',brokers:[env.PAYMENT_TEST_KAFKA_BROKER],retry:{retries:0},logLevel:logLevel.NOTHING,connectionTimeout:1000,requestTimeout:1000}).admin();try{await a.connect();await a.createTopics({topics:[{topic:'gigzlk.payment.outbox-test.v1',numPartitions:1,replicationFactor:1}]});ready=true;break;}catch{}finally{await a.disconnect().catch(()=>{});}await delay(1000);}if(!ready)throw Error('Owned Kafka not ready');
 }
 const npm=(label,args)=>run(label,'cmd.exe',['/d','/c','npm.cmd',...args]);
 await npm('migrate',['exec','--','prisma','migrate','deploy','--config','./prisma7.config.ts']);
 if(!process.argv.includes('--persistence-only')){
  for(const task of [['build',['run','build']],['typecheck',['exec','--','tsc','--noEmit']],['lint',['exec','--','eslint','src/**/*.ts','test/**/*.ts']],['unit',['test','--','--runInBand']],['http',['run','test:e2e','--','--runInBand']]])await npm(...task);
 }
 for(const suite of ['payment.repository','outbox.repository','outbox.kafka','payment-hold','payment-movements','payhere-sandbox'].filter(s=>(!process.argv.includes('--native-postgres')||s!=='outbox.kafka')&&(!process.argv.includes('--payhere-only')||s==='payhere-sandbox')))await run(suite,'node',['--experimental-vm-modules','./node_modules/jest/bin/jest.js','--config','./test/jest-e2e.json','--runInBand','--testRegex',suite.replaceAll('.','[.]')+'[.]integration-spec[.]ts$']);
 await run('legacy-migration','node',['test/payment-hold-migration-smoke.cjs']);
 console.log('All selected PayHere/Payment verification passed. Synthetic callbacks, no real PayHere request.');
 }finally{if(native){try{native.local('pg_ctl.exe',['-D',native.data,'-m','fast','-w','stop']);console.log('Owned native PostgreSQL stopped; retained ignored test fixture files.');}catch{console.error('Owned native PostgreSQL stop not confirmed');process.exitCode=1;}}for(const n of owned.reverse()){try{docker('rm','-f',n);}catch{console.error('Owned teardown not confirmed: '+n);process.exitCode=1;}}}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
