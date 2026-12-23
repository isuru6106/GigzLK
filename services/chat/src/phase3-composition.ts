import type {IncomingMessage} from 'node:http';
import type {Socket} from 'socket.io';
import {Pool} from 'pg';
import {ChatService,UnavailableChatAuthority,type ChatAuthority,type ChatPrincipal,type ConversationContext} from './chat';
import {ChatSocketGateway,DeniedSocketAuthority,type SocketAuthority} from './socket-gateway';
import {ChatRedactionHandoff} from './redaction-handoff';

export type ChatSession = Readonly<ChatPrincipal & {sessionId:string;expiresAt:number;bindingId?:string}>;
export interface ChatSessionPorts {
  // Server-owned opaque cookie custody -> authoritative Auth session check.
  // No token decoding or caller-supplied account ID can implement this port.
  // Full fresh checkpoint: identity, session, parties, exact action and grant.
  authorizeAction?(session:ChatSession,assignmentId:string,action:"OPEN"|"HISTORY"|"SEND",signal:AbortSignal):Promise<ConversationContext>;
  requireRedactionPublication?(signal:AbortSignal):Promise<void>;
  admitCookie(selector:string,signal:AbortSignal):Promise<ChatSession>;
  current(session:ChatSession,signal:AbortSignal):Promise<ChatSession>;
  // Host policy must authorize the exact action as well as bind current parties.
  conversation(session:ChatSession,assignmentId:string,action:'OPEN'|'HISTORY'|'SEND',signal:AbortSignal):Promise<ConversationContext>;
}
const ref=(v:unknown):v is string=>typeof v==='string' && /^[\x21-\x7e]{1,200}$/.test(v);
const same=(a:ChatSession,b:ChatSession)=>{if(!b || a.accountId!==b.accountId || a.serviceId!==b.serviceId || a.sessionId!==b.sessionId || a.bindingId!==b.bindingId ||
  !Number.isSafeInteger(b.expiresAt) || b.expiresAt<=Date.now() || b.expiresAt>a.expiresAt)throw Error('Chat session changed')};

export function phase3ChatComposition(env:NodeJS.ProcessEnv,ports?:ChatSessionPorts){
  const enabled=()=>env.CHAT_ACCEPTING_COMPOSITION==='true' && process.env.NODE_ENV!=='production' &&
    ['test','development'].includes(env.NODE_ENV??'') && env.CHAT_RUNTIME_PROFILE==='REVIEWED_NON_PRODUCTION';
  if(env.CHAT_ACCEPTING_COMPOSITION===undefined || env.CHAT_ACCEPTING_COMPOSITION==='false')return undefined;
  const cookieName=env.CHAT_SESSION_COOKIE_NAME,origin=env.CHAT_BROWSER_ORIGIN;
  if(!enabled() || env.PORT!=='3015' || !cookieName || !/^[A-Za-z0-9_-]{1,100}$/.test(cookieName) ||
    /preauth|recovery/i.test(cookieName) || !origin || !ports ||
    !['admitCookie','current','conversation'].every(k=>typeof ports[k as keyof ChatSessionPorts]==='function'))throw Error('Chat accepting ports unavailable');
  const url=new URL(origin);
  if(url.origin!==origin || (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))) ||
    !(env.CHAT_SOCKET_ORIGINS??'').split(',').includes(origin))throw Error('Chat browser origin unavailable');
  const admitCookie=ports.admitCookie.bind(ports),current=ports.current.bind(ports),conversation=ports.conversation.bind(ports);
  const compoundAction=ports.authorizeAction?.bind(ports);
  let active=0;
  const check=()=>{if(!enabled())throw Error('Chat composition disabled')};
  async function bounded<T>(run:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    check();if(active>=32)throw Error('Chat authority capacity exceeded');active++;
    const c=new AbortController(),deadline=performance.now()+2000;let work:Promise<T>|undefined;
    const timer=setTimeout(()=>c.abort(),2000);
    try{
      work=Promise.resolve().then(()=>{check();if(performance.now()>=deadline || c.signal.aborted)throw Error('Chat authority deadline');return run(c.signal)});
      const result=await new Promise<T>((resolve,reject)=>{
        const abort=()=>reject(Error('Chat authority unavailable'));c.signal.addEventListener('abort',abort,{once:true});
        work!.then(v=>{c.signal.removeEventListener('abort',abort);resolve(v)},()=>{c.signal.removeEventListener('abort',abort);abort()});
      });check();if(performance.now()>=deadline || c.signal.aborted)throw Error('Chat authority deadline');return result;
    }finally{clearTimeout(timer);c.abort();void (work??Promise.resolve()).then(()=>{active--},()=>{active--})}
  }
  function selector(request:IncomingMessage):string{
    check();const cookies=request.headersDistinct.cookie;
    if(cookies?.length!==1 || cookies[0].length>4096 || request.headersDistinct.authorization?.length)throw Error('Chat cookie unavailable');
    const pairs=cookies[0].split(';').map(p=>p.trim()),matches=pairs.filter(p=>p.startsWith(cookieName+'='));
    if(matches.length!==1)throw Error('Chat cookie unavailable');
    const value=matches[0].slice(cookieName!.length+1);
    if(!/^[A-Za-z0-9_-]{32,256}$/.test(value))throw Error('Chat cookie unavailable');
    return value;
  }
  async function admit(request:IncomingMessage):Promise<ChatSession>{
    const proof=selector(request),s=await bounded(signal=>admitCookie(proof,signal));
    const session=Object.freeze({accountId:s?.accountId,serviceId:s?.serviceId,sessionId:s?.sessionId,expiresAt:s?.expiresAt,...(s?.bindingId!==undefined?{bindingId:s.bindingId}:{})});
    if((session.bindingId!==undefined&&!ref(session.bindingId))||!ref(session.accountId)||!ref(session.serviceId)||!ref(session.sessionId)||!Number.isSafeInteger(session.expiresAt)||session.expiresAt<=Date.now())throw Error('Chat session invalid');
    await verify(session);return session;
  }
  async function verify(session:ChatSession){check();same(session,session);same(session,await bounded(signal=>current(session,signal)));return session}
  function authority(
    session: ChatSession,
    action: "OPEN" | "HISTORY" | "SEND",
  ): ChatAuthority {
    return Object.freeze({
      ...(compoundAction
        ? {
            admittedPrincipal: Object.freeze({
              accountId: session.accountId,
              serviceId: session.serviceId,
            }),
            async authorizeAction(
              supplied: ChatPrincipal,
              id: string,
              requested: "OPEN" | "HISTORY" | "SEND",
            ) {
              check();
              same(session, session);
              if (
                supplied.accountId !== session.accountId ||
                supplied.serviceId !== session.serviceId ||
                !ref(id)
              )
                throw Error("Chat binding invalid");
              const value = await bounded((signal) =>
                compoundAction(session, id, requested, signal),
              );
              check();
              same(session, session);
              if (
                value.assignmentId !== id ||
                !ref(value.workerId) ||
                !ref(value.publisherId) ||
                value.workerId === value.publisherId ||
                ![value.workerId, value.publisherId].includes(session.accountId)
              )
                throw Error("Chat membership unavailable");
              return Object.freeze({ ...value });
            },
          }
        : {}),
      verify: () => verify(session),
      async requireAction(
        supplied: ChatPrincipal,
        assignmentId: string,
        requested: "OPEN" | "HISTORY" | "SEND",
      ) {
        await authority(session, requested).requireConversation(
          supplied,
          assignmentId,
        );
      },
      async requireConversation(supplied: ChatPrincipal, assignmentId: string) {
        await verify(session);
        if (
          supplied.accountId !== session.accountId ||
          supplied.serviceId !== session.serviceId ||
          !ref(assignmentId)
        )
          throw Error("Chat binding invalid");
        const value = await bounded((signal) =>
          conversation(session, assignmentId, action, signal),
        );
        const result = Object.freeze({
          assignmentId: value?.assignmentId,
          workerId: value?.workerId,
          publisherId: value?.publisherId,
        });
        if (
          result.assignmentId !== assignmentId ||
          !ref(result.workerId) ||
          !ref(result.publisherId) ||
          result.workerId === result.publisherId ||
          ![result.workerId, result.publisherId].includes(session.accountId)
        )
          throw Error("Chat membership unavailable");
        await verify(session);
        return result;
      },
    });
  }
  const socketAuthority:SocketAuthority={async admit(socket:Socket){
    if(Object.keys(socket.handshake.auth??{}).length || Object.keys(socket.handshake.query).some(k=>!['EIO','transport','t'].includes(k)) ||
      socket.handshake.headers.origin!==origin)throw Error('Chat handshake denied');
    const session=await admit(socket.request);return authority(session,'HISTORY');
  },async notification(){throw Error('Notification socket permission unavailable')}};
  return Object.freeze({socketAuthority,assertCurrent:check,
    // Rebind each domain action to the admitted session via the pinned verifier.
    service(pool:Pool,pinned:ChatAuthority){
      return new ChatService(pool,pinned);
    },
    httpAuthority:{forRequest(request:IncomingMessage):ChatAuthority{
      // Cookie authority here is only for recovery reads. Browser/native HTTP
      // mutations need their separate reviewed CSRF/delegation contract.
      if(request.method!=='GET' || request.headersDistinct.origin?.length!==1 || request.headersDistinct.origin[0]!==origin ||
        !/^\/internal\/v1\/chat\/conversations\/[0-9a-f-]{36}\/messages(?:\?|$)/i.test(request.url??''))throw Error('Chat recovery request unavailable');
      const action='HISTORY' as const;
      const session=admit(request);void session.catch(()=>{});
      return {async verify(){return verify(await session)},async requireConversation(principal:ChatPrincipal,id:string){return authority(await session,action).requireConversation(principal,id)},async requireAction(principal:ChatPrincipal,id:string,requested:'OPEN'|'HISTORY'|'SEND'){await authority(await session,requested).requireConversation(principal,id)}};
    }},
  });
}

/** Explicit host factory: missing adapters never cause synthetic fallback. */
export function createPhase3ChatGateway(server:ConstructorParameters<typeof ChatSocketGateway>[0],pool:Pool,env:NodeJS.ProcessEnv,
  ready:()=>boolean,ports?:ChatSessionPorts){
  const composition=phase3ChatComposition(env,ports);
  const publication=ports?.requireRedactionPublication?.bind(ports);
  const redactionReady=()=>{
    if(!composition || env.CHAT_REDACTION_RELAY_ENABLED!=='true' || !publication || !ready())throw Error('Chat relay unavailable');
    composition.assertCurrent();
  };
  const gateway=new ChatSocketGateway(server,composition?.socketAuthority??new DeniedSocketAuthority(),
    pinned=>composition?composition.service(pool,pinned):new ChatService(pool,pinned),(env.CHAT_SOCKET_ORIGINS??'').split(',').filter(Boolean),ready,redactionReady);
  return Object.freeze({gateway,httpAuthority:composition?.httpAuthority??{forRequest:()=>new UnavailableChatAuthority()},
    redactions:new ChatRedactionHandoff(pool,{assertReady:redactionReady,async publish(ref,signal){
      redactionReady();signal.throwIfAborted();
      const c=new AbortController(),timer=setTimeout(()=>c.abort(),2000);
      const abort=()=>c.abort();signal.addEventListener('abort',abort,{once:true});
      if(signal.aborted)c.abort();
      try{await Promise.race([Promise.resolve().then(()=>{c.signal.throwIfAborted();return publication!(c.signal)}),new Promise<never>((_resolve,reject)=>c.signal.addEventListener('abort',()=>reject(Error('Chat relay unavailable')),{once:true}))]);
        // Authority may wait while the operator revokes relay enablement. Deny
        // before either local or cross-node invalidation; custody then rolls back.
        c.signal.throwIfAborted();redactionReady();clearTimeout(timer);
        // Re-evaluate the live flag after every recipient/transport wait too.
        await gateway.invalidateConversation(ref,()=>{
          signal.throwIfAborted();redactionReady();
        });
      }finally{signal.removeEventListener('abort',abort);clearTimeout(timer);c.abort()}
    }})});
}
