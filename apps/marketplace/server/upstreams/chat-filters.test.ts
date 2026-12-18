import { recoverChatHistory } from '../../lib/chat-history.ts';
import { createChatTombstones } from '../../lib/chat-tombstones.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {project,requestSpec} from '../../../../packages/bff/service-contracts.ts';
import {parseJobQuery} from '../../../../packages/bff/job-filters.ts';
import {parseNativeChatMessage} from '../../../../services/chat/src/message-contract.ts';
import {createBrowserServices} from '../../../../packages/bff/browser.ts';
import {createServiceBff,type BffAuthority} from '../../../../packages/bff/http.ts';
import {createInternalClients} from '../../../../packages/bff/internal-http.ts';
import {createChatRealtime} from '../../lib/realtime/chat.ts';
import {Server} from 'socket.io';

const id=randomUUID(),stamp='2026-12-18T00:00:00.000Z';
const native={sequence:'1',sender_id:'bound-worker',body:'Hello',created_at:stamp};
test('canonical Chat tombstones survive native, BFF and browser round trips',async()=>{
  for(const message of [{...native,body:null},{...native,body:null,deleted:true}]){
    assert.deepEqual(parseNativeChatMessage(message),{...native,body:null,deleted:true});
    const view=project('chat.history',[message],{id})[0];
    assert.equal(view.text,null);assert.equal(view.deleted,true);
    const browser=createBrowserServices((async()=>Response.json([view])) as typeof fetch);
    const result=await browser.call('chat.history',{id});
    assert.equal(result.kind,'success');if(result.kind==='success')assert.deepEqual(result.value,[view]);
  }
  assert.throws(()=>requestSpec('chat.send',{id,requestId:randomUUID(),text:null as unknown as string}));
  assert.throws(()=>requestSpec('chat.send',{id,requestId:randomUUID(),text:'\ud800'}));
  for(const message of [{...native,deleted:true},{...native,body:null,deleted:false},{...native,body:2},
      {...native,body:''},{...native,privateBody:'leak'},{...native,sequence:'9223372036854775808'},
      {...native,created_at:'2026-02-30T00:00:00.000Z'}]){
    assert.throws(()=>project('chat.history',[message],{id}));
  }
});
test('filter serializer preserves browser names, maps integer minor units and rejects ambiguous queries',async()=>{
  const input={q:'painting',after:id,limit:10,minPay:100,maxPay:500,sort:'pay_desc' as const};
  const spec=requestSpec('jobs.list',input);
  assert.equal(spec.path,`/internal/v1/marketplace/jobs?q=painting&after=${id}&limit=10&sort=pay_desc&minBudgetMinor=100&maxBudgetMinor=500`);
  let path='';const browser=createBrowserServices((async(url)=>{path=String(url);return Response.json({items:[],nextCursor:null})}) as typeof fetch);
  assert.equal((await browser.call('jobs.list',input)).kind,'success');
  const query=new URL(path,'https://bff.test').searchParams;
  assert.equal(query.get('minPay'),'100');assert.equal(query.has('minBudgetMinor'),false);
  assert.deepEqual(parseJobQuery(query),input);
  for(const q of ['minPay=1&minPay=2','sort=arbitrary','minPay=1.5','minPay=0','minPay=501&maxPay=500',
      'maxPay=2147483648','category=','location=%00','shiftType=%20','role=ADMIN','limit=01','limit=101','after=bad','q=%20'])
    assert.throws(()=>parseJobQuery(new URLSearchParams(q)));
});
test('real HTTP BFF forwards pay/sort selectors while preserving current authority and errors',async()=>{
  let path='',calls=0,unavailable=false;
  const server=createServer((req,res)=>{path=req.url!;calls++;res.setHeader('content-type','application/json');
    res.statusCode=unavailable?503:200;res.end(JSON.stringify(unavailable?{code:'JOB_FILTER_NOT_AVAILABLE'}:{items:[],nextCursor:null}));});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
  const authority:BffAuthority={async resolve(_request,audience){return {contextId:'synthetic',audience}},
    async requireCsrf(){},async csrfToken(){return 'synthetic'},async credentials(){return {authorization:'Bearer fixture'}},
    async requireDisclosure(){},async beginMutation(){throw Error('No writes allowed')}};
  const bff=createServiceBff({assertReady(){},origin:'https://bff.test',audience:'MARKETPLACE',timeoutMs:2000,authority,
    clients:createInternalClients({marketplace:{origin,timeoutMs:1000,maxInFlight:2,failureThreshold:3,cooldownMs:1000,allowDisposableLoopback:true}})});
  try{
    const get=(query:string)=>bff(new Request('https://bff.test/api/v1/jobs?'+query),['jobs']);
    assert.equal((await get('minPay=100&maxPay=200&sort=newest')).status,200);
    assert.equal(path,'/internal/v1/marketplace/jobs?sort=newest&minBudgetMinor=100&maxBudgetMinor=200');
    assert.equal((await get('minPay=100&minPay=200')).status,400);assert.equal(calls,1);
    unavailable=true;assert.equal((await get('category=EVENTS')).status,503);
    assert.equal(path,'/internal/v1/marketplace/jobs?category=EVENTS');
    assert.equal(calls,2);
    assert.equal((await get('category=painting')).status,400);assert.equal(calls,2);
    assert.equal((await get('category=EVENTS&location=LK-11&shiftType=NIGHT&sort=id_asc')).status,503);
    assert.equal(path,'/internal/v1/marketplace/jobs?category=EVENTS&location=LK-11&shiftType=NIGHT&sort=id_asc');assert.equal(calls,3);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
test('Socket.IO redaction overwrites cached text and delayed ACK cannot resurrect it',async()=>{
  const http=createServer(),io=new Server(http,{transports:['websocket']});
  const messages:(string|null)[]=[];
  io.on('connection',socket=>{
    socket.on('chat:join',(data,ack)=>ack({ok:true,data}));
    socket.on('chat:message',(data,ack)=>{
      assert.equal(data.conversationId,id);
      socket.emit('chat:message',{conversationId:id,message:native});
      socket.emit('chat:message',{conversationId:id,message:{...native,body:null}});
      socket.emit('chat:message',{conversationId:id,message:{...native,body:null,deleted:true}});
      for(let i=2;i<106;i++) socket.emit('chat:message',{conversationId:id,message:{...native,sequence:String(i),body:'Later '+i}});
      ack({ok:true,data:native});
    });
  });
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+(http.address() as {port:number}).port;
  const flags=new Map<string,string>();
  const client=createChatRealtime({origin,browserOrigin:origin,ackMs:1000,allowDisposableLoopback:true,
    readiness:{uiEnabled:true,handshakeReviewed:true},assertCurrent(){},
    flags:{getItem:k=>flags.get(k)??null,setItem:(k,v)=>{flags.set(k,v)},removeItem:k=>{flags.delete(k)}},
    onMessage:(_conversation,m)=>{messages.push(m.text)}});
  try{assert.equal((await client.join(id)).kind,'joined');assert.equal((await client.send(id,randomUUID(),'Hello')).kind,'sent');
    assert.deepEqual(messages.slice(0,2),['Hello',null]);
    assert.equal(messages.filter(text=>text==='Hello').length,1);
    assert.equal(messages.length,106);assert.equal(flags.size,0);
  }finally{client.close();await io.close();if(http.listening)await new Promise<void>(resolve=>http.close(()=>resolve()));}
});


test('full history recovery starts at zero, paginates old redactions and rejects partial/stale scopes',async()=>{
  const requests:string[]=[];const cache=createChatTombstones();
  const row=(sequence:number,text:string|null='Fixture')=>({sequence:String(sequence),senderId:'worker',text,createdAt:'2026-12-18T00:00:00.000Z'});
  cache.merge(id,[row(1,'Old text')]);
  const rows=await recoverChatHistory(async after=>{requests.push(after);return after==='0'?Array.from({length:50},(_,i)=>row(i+1,i===0?null:'Fixture')):[]},()=>{});
  assert.deepEqual(requests,['0','50']);cache.merge(id,rows);cache.merge(id,[row(1,'Old text')]);assert.equal(cache.read(id,'1')?.text,null);
  // A fresh page scope/reload uses the authoritative snapshot, not old cache state.
  const reloaded=createChatTombstones();reloaded.merge(id,rows);assert.equal(reloaded.read(id,'1')?.text,null);
  await assert.rejects(recoverChatHistory(async()=>Array.from({length:50},(_,i)=>row(i+1)),()=>{}));
  await assert.rejects(recoverChatHistory(async()=>{throw Error('Authority unavailable')},()=>{}));
  let current=true;await assert.rejects(recoverChatHistory(async()=>{current=false;return []},()=>{if(!current)throw Error('Revoked')}));
});

test('rejoining requests full recovery and retains tombstones against stale ACKs',async()=>{
  const http=createServer(),io=new Server(http,{transports:['websocket']});let joins=0,refreshes=0;const seen:(string|null)[]=[];
  io.on('connection',socket=>{socket.on('chat:join',(data,ack)=>{joins++;ack({ok:true,data})});
    socket.on('chat:message',(_data,ack)=>ack({ok:true,data:{...native,body:joins===1?null:native.body}}));});
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+(http.address() as {port:number}).port;
  const flags=new Map<string,string>();const client=createChatRealtime({origin,browserOrigin:origin,ackMs:1000,allowDisposableLoopback:true,
    readiness:{uiEnabled:true,handshakeReviewed:true},assertCurrent(){},flags:{getItem:k=>flags.get(k)??null,setItem:(k,v)=>{flags.set(k,v)},removeItem:k=>{flags.delete(k)}},
    onMessage:(_id,m)=>{seen.push(m.text)},onHistoryNeeded(){refreshes++}});
  try{assert.equal((await client.join(id)).kind,'joined');assert.equal((await client.send(id,randomUUID(),'Fixture')).kind,'sent');
    assert.equal((await client.join(id)).kind,'joined');assert.equal((await client.send(id,randomUUID(),'Fixture')).kind,'sent');
    assert.deepEqual(seen,[null]);assert.ok(refreshes>=2);
  }finally{client.close();await io.close();if(http.listening)await new Promise<void>(resolve=>http.close(()=>resolve()))}
});
