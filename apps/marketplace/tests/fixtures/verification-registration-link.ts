import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {resolve} from 'node:path';
import * as crypto from 'node:crypto';
import ts from 'typescript';
// Execute the real producer function. Persistence/admission are labelled doubles;
// URL construction and random token generation are the production implementation.
export async function verificationRegistrationLink():Promise<{url:string;tokenHash:string}>{
 const source=resolve(__dirname,'../../../../services/auth/src/phase3/verification-registration.ts');
 const compiled=ts.transpileModule(readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const compiledModule={exports:{} as Record<string,unknown>};let tokenHash='',url='';
 const tx={$executeRaw:async()=>0,$queryRaw:async()=>[{expiresAt:new Date(Date.now()+1800000)}],emailVerificationToken:{create:async(input:{data:{tokenHash:string}})=>{tokenHash=input.data.tokenHash;}}};
 class RegistrationFixture{async register(_dto:unknown,current:(tx:unknown)=>Promise<void>,created:(tx:unknown,account:{id:string})=>Promise<void>){await current(tx);await created(tx,{id:crypto.randomUUID()});return {id:crypto.randomUUID(),status:'PENDING_VERIFICATION'};}}
 new Script(compiled,{filename:source}).runInNewContext({module:compiledModule,exports:compiledModule.exports,URL,URLSearchParams,encodeURIComponent,
  require(name:string){if(name==='node:crypto')return crypto;if(name==='../registration/registration.service')return {RegistrationService:RegistrationFixture};if(name==='../email-verification/verification-token')return {hashVerificationToken:(token:string)=>crypto.createHash('sha256').update(token).digest('hex')};if(name==='../sessions/auth-admission-lock')return {admissionUnavailable:()=>Error('Synthetic authority unavailable')};throw Error('Unexpected producer dependency');},
 });
 const create=compiledModule.exports.createVerificationRegistration as (...args:unknown[])=> (dto:unknown,evidence:unknown)=>Promise<unknown>;
 const run=create({}, {requireCurrent:async()=>{},revalidate:async()=>{}},{requireIssue:async()=>{},notifications:{submit:async(input:{verificationUrl:string})=>{url=input.verificationUrl;}}});
 await run({email:'synthetic@example.test',password:'Synthetic fixture password 123!'},{proof:{action:'REGISTER',stage:'PAYLOAD',operationId:crypto.randomUUID()}});
 if(!url||!tokenHash)throw Error('Producer did not dispatch synthetic verification');return {url,tokenHash};
}
