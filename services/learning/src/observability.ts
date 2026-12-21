import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';

type Request = { method: string; originalUrl?: string; url: string };
type Response = { statusCode: number; setHeader(name: string, value: string): void; end(body: string): void; on(event: 'finish', handler: () => void): void };
const errors = new WeakMap<object, string>();
// A bounded internal diagnostic tag only; never forward exception text or claims.
export function observeAuthUnavailable(response: object, code: unknown) {
  if (code === 'AUTH_UNAVAILABLE') errors.set(response, 'AUTH_UNAVAILABLE');
}
export function learningObservability(pool: Pool, write: (line: string) => void = line => process.stdout.write(line + '\n')) {
  const buckets = [0.01,0.05,0.1,0.5,1,5];
  const requests = new Map<string, number>(), histogram = buckets.map(() => 0);
  let total = 0, sum = 0, pending: Promise<boolean> | undefined;
  const increment = (key: string) => requests.set(key,(requests.get(key) ?? 0)+1);
  const readiness = () => {
    if (!pending) {
      const probe = {text:'SELECT 1',query_timeout:1000};
      pending = Promise.resolve().then(()=>pool.query(probe)).then(()=>true,()=>false);
      void pending.then(()=>{pending=undefined;});
    }
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([pending,new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),1500);timer.unref();})]).finally(()=>clearTimeout(timer));
  };
  return (req: Request, res: Response, next: () => void) => {
    const requestId=randomBytes(16).toString('hex'), started=performance.now();
    const url=req.originalUrl ?? req.url;
    const route=url==='/health'?'health':url==='/ready'?'ready':url==='/metrics'?'metrics':
      /^\/api\/v1\/learning\/courses\/[0-9a-f-]{36}\/progress$/.test(url)?'progress':
      /^\/api\/v1\/learning\/courses\/[0-9a-f-]{36}$/.test(url)?'course':'other';
    const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(req.method)?req.method:'OTHER';
    res.setHeader('X-Request-ID',requestId);res.setHeader('Cache-Control','no-store');
    res.on('finish',()=>{
      if(route==='metrics')return;
      const seconds=Math.max(0,(performance.now()-started)/1000),status=String(res.statusCode);
      const code=res.statusCode===503?(errors.get(res) ?? 'DOMAIN_UNAVAILABLE'):'OTHER';
      increment('route="'+route+'",method="'+method+'",status="'+status+'",code="'+code+'"');
      total++;sum+=seconds;for(let i=0;i<buckets.length;i++)if(seconds<=buckets[i])histogram[i]++;
      // Closed field set; no raw URL, query, address, headers, body or exception.
      try {write(JSON.stringify({event:'http_request',service:'learning',requestId,route,method,status:Number(status),durationMs:Math.round(seconds*100000)/100,code}));} catch { /* Logging failure supplies no authority. */ }
    });
    const json=(status:number,body:object)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(body));};
    if(req.method==='GET'&&url==='/health'){json(200,{status:'UP'});return;}
    if(req.method==='GET'&&url==='/ready'){void readiness().then(ok=>json(ok?200:503,{status:ok?'READY':'NOT_READY'}));return;}
    if(req.method==='GET'&&url==='/metrics'){
      const lines=['# TYPE gigzlk_http_responses_total counter'];
      for(const [labels,value] of requests)lines.push('gigzlk_http_responses_total{'+labels+'} '+value);
      lines.push('# TYPE gigzlk_http_request_duration_seconds histogram');
      buckets.forEach((b,i)=>lines.push('gigzlk_http_request_duration_seconds_bucket{le="'+b+'"} '+histogram[i]));
      lines.push('gigzlk_http_request_duration_seconds_bucket{le="+Inf"} '+total,'gigzlk_http_request_duration_seconds_count '+total,'gigzlk_http_request_duration_seconds_sum '+sum);
      for(const [name,value] of Object.entries({total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount,max:5}))
        lines.push('gigzlk_db_pool_'+name+' '+value);
      res.statusCode=200;res.setHeader('Content-Type','text/plain; version=0.0.4');res.end(lines.join('\n')+'\n');return;
    }
    next();
  };
}
