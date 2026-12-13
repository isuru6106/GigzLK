// Task-owned disposable verification only; no shared credentials or volumes.
const {spawn,spawnSync}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {writeFileSync}=require('node:fs');
const {resolve,join}=require('node:path');
const {createServer}=require('node:net');
const {setTimeout:delay}=require('node:timers/promises');
const root=resolve(__dirname,'../..'), prefix='m3-slice4-'+randomBytes(6).toString('hex');
const password=randomBytes(24).toString('hex'), owned=[];
const env={...process.env,POSTGRES_PASSWORD:password,NODE_ENV:'test'};
function docker(...args){const r=spawnSync('docker',args,{env,encoding:'utf8',windowsHide:true,timeout:60000});if(r.status!==0)throw Error('Owned Docker command failed: '+args[0]);return r.stdout.trim();}
async function command(label,cwd,cmd,args,extra={},timeout=600000){
 const started=Date.now();const child=spawn(cmd,args,{cwd,env:{...env,...extra},windowsHide:true});let out='';
 child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>out+=b);
 const timer=setTimeout(()=>{if(process.platform==='win32')spawnSync('taskkill',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});else child.kill();},timeout);
 const code=await new Promise((r,j)=>{child.once('error',j);child.once('close',r);});clearTimeout(timer);
 out=out.replaceAll(password,'[redacted]');writeFileSync(join(process.env.TEMP,`gigzlk-slice4-${label}.log`),out);
 const summary=out.split(/\r?\n/).filter(l=>/Tests:|Test Suites:|Tests run:|BUILD SUCCESS|BUILD FAILURE|error TS|error |fail |pass /.test(l));
 console.log(label+': exit='+code+' elapsed='+Math.round((Date.now()-started)/1000)+'s');console.log(summary.slice(-20).join('\n'));
 if(code!==0)throw Error(label+' failed; sanitized log in temporary directory');
}
const npm=(label,service,args,extra)=>command(label,join(root,'services',service),'cmd.exe',['/d','/c','npm.cmd',...args],extra);
async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
(async()=>{try{
 const pg=prefix+'-pg';docker('run','-d','--name',pg,'-e','POSTGRES_PASSWORD','-e','POSTGRES_USER=fixture','-p','127.0.0.1::5432','postgres:17-bookworm');owned.push(pg);
 let ready=false;for(let i=0;i<60;i++){try{docker('exec',pg,'pg_isready','-U','fixture');ready=true;break;}catch{}await delay(1000);}if(!ready)throw Error('Owned PostgreSQL unavailable');
 const port=docker('port',pg,'5432/tcp').split(':').pop();
 for(const db of ['gigzlk_payment_test','gigzlk_notification_test','gigzlk_chat','gigzlk_operations_test','gigzlk_reviews_test'])docker('exec',pg,'createdb','-U','fixture',db);
 const redis=prefix+'-redis';docker('run','-d','--name',redis,'-p','127.0.0.1::6379','redis:7-bookworm');owned.push(redis);const redisPort=docker('port',redis,'6379/tcp').split(':').pop();
 let kafkaPort;
 if(!process.argv.includes('--from-notification') && !process.argv.includes('--from-chat')){
 kafkaPort=await freePort();const kafka=prefix+'-kafka';const vars={CLUSTER_ID:'o7B8IiNhS2yOY5Pm98AwmQ',KAFKA_NODE_ID:'1',KAFKA_PROCESS_ROLES:'broker,controller',KAFKA_LISTENERS:'PLAINTEXT://:9092,CONTROLLER://:9093',KAFKA_ADVERTISED_LISTENERS:'PLAINTEXT://127.0.0.1:'+kafkaPort,KAFKA_LISTENER_SECURITY_PROTOCOL_MAP:'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',KAFKA_CONTROLLER_LISTENER_NAMES:'CONTROLLER',KAFKA_CONTROLLER_QUORUM_VOTERS:'1@localhost:9093',KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR:'1',KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR:'1',KAFKA_TRANSACTION_STATE_LOG_MIN_ISR:'1',KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS:'0',KAFKA_AUTO_CREATE_TOPICS_ENABLE:'false',KAFKA_HEAP_OPTS:'-Xms256m -Xmx512m'};
 docker('run','-d','--name',kafka,...Object.entries(vars).flatMap(([k,v])=>['-e',k+'='+v]),'-p',`127.0.0.1:${kafkaPort}:9092`,'apache/kafka:4.3.1');owned.push(kafka);
  const {Kafka,logLevel}=require(join(root,'services/payment/node_modules/kafkajs'));
 ready=false;for(let i=0;i<60;i++){
  const admin=new Kafka({clientId:'slice4-owned-readiness',brokers:['127.0.0.1:'+kafkaPort],logLevel:logLevel.NOTHING,retry:{retries:0},connectionTimeout:1000,requestTimeout:1000}).admin();
  try{await admin.connect();await admin.createTopics({topics:[{topic:'gigzlk.payment.outbox-test.v1',numPartitions:1,replicationFactor:1}]});ready=true;break;}catch{}finally{await admin.disconnect().catch(()=>{});}await delay(1000);
 }if(!ready)throw Error('Owned Kafka unavailable');
 }
 const url=db=>`postgresql://fixture:${password}@127.0.0.1:${port}/${db}`;
 for(const service of ['payment','notification']){
  if(process.argv.includes('--from-chat') || (service==='payment' && process.argv.includes('--from-notification')))continue;
  const e={DATABASE_URL:url('gigzlk_'+service+'_test')};if(service==='payment')e.PAYMENT_TEST_KAFKA_BROKER='127.0.0.1:'+kafkaPort;
  await npm(service+'-migrate',service,['exec','--','prisma','migrate','deploy','--config','./prisma7.config.ts'],e);
  if (!(service==='payment' && process.argv.includes('--resume-payment-pg'))) {
  await npm(service+'-build',service,['run','build'],e);
  await npm(service+'-typecheck',service,['exec','--','tsc','--noEmit'],e);
  await npm(service+'-lint',service,['exec','--','eslint','src/**/*.ts','test/**/*.ts'],e);
  await npm(service+'-unit',service,['test','--','--runInBand'],e);
  await npm(service+'-http',service,['run','test:e2e','--','--runInBand'],e);
  }
  // Preserve each suite's empty-outbox precondition. Broad Jest collection
  // reorders these suites by duration and can contaminate later preconditions.
  const suites=service==='payment'?['payment.repository','outbox.repository','outbox.kafka','payment-hold','payhere-sandbox','payment-movements']:
    ['verification-notification.repository','verification-delivery.repository','notification-inbox','recipient-inbox'];
  for(const suite of suites)await command(service+'-pg-'+suite,join(root,'services',service),'node',['--experimental-vm-modules','./node_modules/jest/bin/jest.js','--config','./test/jest-e2e.json','--runInBand','--testRegex',suite.replaceAll('.','[.]')+'[.]integration-spec[.]ts$'],e);
  if(service==='payment')await command('payment-migration-smoke',join(root,'services',service),'node',['test/payment-hold-migration-smoke.cjs'],e);
  else for(const smoke of ['worker-process-smoke','notification-inbox-process-smoke'])await command(smoke,join(root,'services',service),'node',['test/'+smoke+'.cjs'],e);
 }
 const chatEnv={CHAT_TEST_DATABASE_URL:url('gigzlk_chat'),CHAT_TEST_REDIS_URL:'redis://127.0.0.1:'+redisPort};
 for(const task of ['build','typecheck','lint','test','test:socket'])await npm('chat-'+task.replace(':','-'),'chat',['run',task],chatEnv);
 await command('candidate-consumers',root,'node',['--test','infrastructure/member3/contract-read-consumers.cjs']);
 for(const service of ['operations','reviews']){
  const e={SPRING_DATASOURCE_URL:`jdbc:postgresql://127.0.0.1:${port}/gigzlk_${service}_test`,SPRING_DATASOURCE_USERNAME:'fixture',SPRING_DATASOURCE_PASSWORD:password,
   [service.toUpperCase()+'_DB_URL']:`jdbc:postgresql://127.0.0.1:${port}/gigzlk_${service}_test`,[service.toUpperCase()+'_DB_USERNAME']:'fixture',[service.toUpperCase()+'_DB_PASSWORD']:password,OPERATIONS_TEST_DB_PASSWORD:password};
  await command(service+'-verify',join(root,'services',service),'cmd.exe',['/d','/c','mvnw.cmd','-B','-ntp','verify'],e);
 }
 console.log('All Slice 4 verification commands passed.');
 }finally{for(const name of owned.reverse()){try{docker('rm','-f',name);}catch{console.error('Owned fixture cleanup failed: '+name);process.exitCode=1;}}}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
