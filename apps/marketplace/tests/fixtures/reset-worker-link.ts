import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {resolve} from 'node:path';
import ts from 'typescript';

// Execute the unchanged producer class with synthetic queue/issuer/notification
// ports. Only its unavailable-error dependency is stubbed; link construction is
// the real reset-worker.ts implementation, not a copied '#token' fixture.
export async function resetWorkerLink(token:string):Promise<string>{
  const source=resolve(__dirname,'../../../../services/auth/src/phase3/reset-worker.ts');
  const compiled=ts.transpileModule(readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const compiledModule={exports:{} as Record<string,unknown>};
  new Script(compiled,{filename:source}).runInNewContext({module:compiledModule,exports:compiledModule.exports,URL,AbortController,setTimeout,clearTimeout,process:{env:{NODE_ENV:'test'}},
    require(name:string){if(name==='../sessions/auth-admission-lock')return {admissionUnavailable:()=>Error('Synthetic worker unavailable')};throw Error('Unexpected worker dependency: '+name);},
  });
  const Worker=compiledModule.exports.Phase3ResetWorker as new(...args:unknown[])=>{tick():Promise<void>;onModuleDestroy():Promise<void>;state():{quarantined:boolean}};
  const operationId='11111111-1111-4111-8111-111111111111';let result:string|undefined,settlement:string|undefined;
  const worker=new Worker({enabled:true,workerEnabled:true,origin:'https://localhost:18444',resetPath:'/password-reset',pollMs:1000},
    {claim:async()=>({operationId,email:'synthetic@example.test'}),settle:async(_proof:unknown,_id:string,state:string)=>{settlement=state;}},
    {policy:'PASSWORD_RESET_V1',issue:async()=>({token,expiresAt:new Date('2030-01-01T00:00:00.000Z')})},
    {submit:async(input:{resetUrl:string})=>{if(result)throw Error('Unexpected second notification');result=input.resetUrl;},lookup:async()=>{},cancel:async()=>{}},
    {assertReady(){},discover:async()=>[{callerIssuer:'synthetic-issuer',operationId}],proof:async()=>({}),issueProof:async()=>({}),eligibleAccount:async()=> 'synthetic-account'},
  );
  try{await worker.tick();if(!result||settlement!=='DONE'||worker.state().quarantined)throw Error('Producer did not confirm synthetic notification custody');return result;}
  finally{await worker.onModuleDestroy();}
}
