// Owned disposable Nginx + synthetic BFF transport; not Auth/session acceptance.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
test('local browser gateway routing and denial boundaries',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gigzlk-gateway-'));
 const name='gigzlk-gateway-review-'+process.pid;
 let calls=0,last,wsCalls=0,wsLast;
 const server=http.createServer(async(req,res)=>{
  calls++;let body='';for await(const chunk of req)body+=chunk;
  last={url:req.url,headers:req.headers,body};
  res.setHeader('Content-Type','application/json');
  if(req.method==='POST'&&(req.headers.origin!=='http://localhost:18081'||req.headers['x-csrf-token']!=='synthetic')){res.statusCode=403;res.end('{"code":"FORBIDDEN"}');return;}
  if(req.url.includes('sort=')||req.url.includes('minPay=')){res.statusCode=400;res.end('{"code":"INVALID_REQUEST"}');return;}
  res.end('{"code":"SYNTHETIC_BFF"}');
 });
 server.on('upgrade',(req,socket)=>{
  wsCalls++;wsLast=req.headers;
  const accept=require('node:crypto').createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
 });
 await new Promise(r=>server.listen(0,'0.0.0.0',r));
 server.on('clientError',(error,socket)=>{console.error('Synthetic upstream parser:',error.code);socket.destroy();});
 const config=fs.readFileSync(path.join(__dirname,'nginx.business-local.conf'),'utf8').replace('host.docker.internal:3000','host.docker.internal:'+server.address().port).replace('host.docker.internal:3015','host.docker.internal:'+server.address().port);
 const file=path.join(dir,'nginx.conf');fs.writeFileSync(file,config);
 try{
  docker('network','create',name);
  docker('run','-d','--network',name,'--name',name,'--add-host','host.docker.internal:host-gateway','-p','127.0.0.1::8080','--mount',`type=bind,source=${file},target=/etc/nginx/nginx.conf,readonly`,'nginx:1.29-alpine');
  docker('exec',name,'nginx','-t');
  const port=docker('port',name,'8080/tcp').split(':').at(-1),base='http://127.0.0.1:'+port;
  const headers={origin:'http://localhost:18081','x-csrf-token':'synthetic','content-type':'application/json'};
  const upgrade=(url='/socket.io/?EIO=4&transport=websocket',extra={},method='GET')=>new Promise((resolve,reject)=>{
   const req=http.request(base+url,{method,headers:{Origin:'http://localhost:18081',Upgrade:'websocket',Connection:'Upgrade','Sec-WebSocket-Key':Buffer.alloc(16,1).toString('base64'),'Sec-WebSocket-Version':'13',Cookie:'synthetic=custody',Authorization:'Bearer forged','X-User-Id':'forged',...extra}});
   req.setTimeout(5000,()=>req.destroy(Error('Handshake deadline')));
   req.on('upgrade',(res,socket)=>{socket.destroy();resolve(res.statusCode)});req.on('response',res=>{res.resume();resolve(res.statusCode)});req.on('error',reject);req.end();
  });
  await t.test('websocket upgrade preserves cookie Origin and drops forged authority',async()=>{
   assert.equal(await upgrade(),101);assert.equal(wsCalls,1);assert.equal(wsLast.connection.toLowerCase(),'upgrade');assert.equal(wsLast.upgrade.toLowerCase(),'websocket');assert.equal(wsLast.cookie,'synthetic=custody');assert.equal(wsLast.origin,'http://localhost:18081');assert.equal(wsLast.authorization,undefined);assert.equal(wsLast['x-user-id'],undefined);
  });
  await t.test('socket denies foreign or missing Origin and non-websocket transport',async()=>{
   const before=wsCalls;for(const origin of ['https://foreign.invalid','http://localhost:18081.evil','null',''])assert.equal(await upgrade(undefined,{Origin:origin}),403);
   for(const url of ['/socket.io/?EIO=4&transport=polling','/socket.io/?EIO=4&transport=websocket&token=forged','/socket.io/?EIO=4&transport=websocket&transport=polling'])assert.equal(await upgrade(url),400);
   assert.equal(await upgrade(undefined,{Upgrade:'h2c'}),400);assert.equal(await upgrade(undefined,{},'POST'),405);assert.equal(await upgrade('/socket.io/extra?EIO=4&transport=websocket'),404);assert.equal(wsCalls,before);
  });
  await t.test('ordinary socket HTTP is denied and ordinary proxy has no Upgrade',async()=>{
   assert.equal((await fetch(base+'/socket.io/?EIO=4&transport=websocket',{headers:{Origin:'http://localhost:18081'}})).status,400);
   await fetch(base+'/api/v1/jobs');assert.equal(last.headers.upgrade,undefined);assert.equal(last.headers.connection,undefined);
  });
  await t.test('four exact POSTs retain body origin CSRF and drop identity headers',async()=>{
   for(const route of ['register','verify-email','password-reset/request','password-reset/confirm']){
    const r=await fetch(base+'/api/v1/auth/'+route,{method:'POST',headers:{...headers,authorization:'Bearer forged','x-user-id':'forged'},body:'{"synthetic":true}'});
    assert.equal(r.status,200);assert.equal(last.url,'/api/v1/auth/'+route);assert.equal(last.body,'{"synthetic":true}');assert.equal(last.headers.origin,headers.origin);assert.equal(last.headers.authorization,undefined);assert.equal(last.headers['x-user-id'],undefined);assert.equal(r.headers.get('cache-control'),'no-store');
   }
  });
  await t.test('unsupported methods and near matches never reach BFF',async()=>{
   const before=calls;for(const [method,url]of [['GET','/api/v1/auth/register'],['PUT','/api/v1/auth/verify-email'],['POST','/api/v1/auth/register/'],['POST','/api/v1/auth/register-extra'],['POST','/api/v1/auth/password-reset'],['POST','/api/v1/auth/password-reset/request/extra']])assert.equal((await fetch(base+url,{method})).status,404);assert.equal(calls,before);
  });
  await t.test('Origin and CSRF rejection is preserved by forwarding',async()=>{
   for(const h of [{...headers,origin:'https://foreign.invalid'},{origin:headers.origin}])assert.equal((await fetch(base+'/api/v1/auth/register',{method:'POST',headers:h,body:'{}'})).status,403);
  });
  await t.test('internal Auth and unapproved Member3 routes stay inaccessible',async()=>{
   const before=calls;for(const url of ['/internal/v1/auth/session/check','/.well-known/jwks.json','/api/v1/payments','/api/v1/chat/conversations'])assert.equal((await fetch(base+url)).status,404);assert.equal(calls,before);
  });
  await t.test('jobs query is not rewritten or downgraded and caches stay disabled',async()=>{
   assert.equal((await fetch(base+'/api/v1/jobs?q=paint&limit=20')).status,200);assert.equal(last.url,'/api/v1/jobs?q=paint&limit=20');
   const before=calls;const r=await fetch(base+'/api/v1/jobs?sort=pay_asc&minPay=100',{headers:{cookie:'synthetic=invalid'}});assert.equal(r.status,400);assert.equal(calls,before+1);assert.equal(last.url,'/api/v1/jobs?sort=pay_asc&minPay=100');assert.equal(last.headers.cookie,'synthetic=invalid');assert.equal(r.headers.get('cache-control'),'no-store');
  });
 }finally{try{docker('rm','-f',name);docker('network','rm',name);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}}
});
