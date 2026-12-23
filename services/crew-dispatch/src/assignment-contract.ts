import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { visit } from 'jsonc-parser';
import { z } from 'zod';
import type { IncomingMessage } from 'node:http';
const id = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const opaque = (max: number) => z.string().min(1).max(max).refine(v => v === v.trim() && !/[\u0000-\u001f\u007f]/.test(v));
export const assignmentWorkSchema = z.object({callerScope:opaque(255),operationId:id,requestId:id,invitationId:id,
  requesterId:id,workerId:id,roleId:id,shiftId:id,shiftRevision:opaque(100)}).strict();
export const assignmentConfirmationSchema = z.object({assignmentId:id,contractId:id,
  assignmentRevision:opaque(100),acceptedContractRevision:opaque(100)}).strict();
export const assignmentOutcomeSchema = z.discriminatedUnion('status',[
  z.object({work:assignmentWorkSchema,status:z.literal('CONFIRMED'),confirmation:assignmentConfirmationSchema}).strict(),
  ...(['UNKNOWN','PENDING','REJECTED'] as const).map(status=>z.object({work:assignmentWorkSchema,status:z.literal(status)}).strict()),
]);
export type AssignmentWork = Readonly<z.infer<typeof assignmentWorkSchema>>;
export type AssignmentConfirmation = Readonly<z.infer<typeof assignmentConfirmationSchema>>;
export type AssignmentOutcome = z.infer<typeof assignmentOutcomeSchema>;
export function exactAssignmentJson(bytes: Buffer): unknown {
  if(bytes.length>8192)throw new BadRequestException({code:'INVALID_REQUEST'});
  try {
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),stack:Set<string>[]=[];
    visit(text,{onObjectBegin:()=>{stack.push(new Set());},onObjectProperty:key=>{if(stack.at(-1)!.has(key))throw Error();stack.at(-1)!.add(key);},
      onObjectEnd:()=>{stack.pop();},onError:()=>{throw Error();}},{disallowComments:true,allowTrailingComma:false});
    const value:unknown=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;
  }catch{throw new BadRequestException({code:'INVALID_REQUEST'});}
}
// Raw-body verify hook: duplicate keys are unrecoverable after ordinary JSON.parse.
// Limit this stricter wire boundary to existing assignment command routes.
export function verifyAssignmentBody(request: IncomingMessage, _response: unknown, bytes: Buffer): void {
  if(request.method==='POST' && /^\/api\/v1\/crew\/assignments(?:\/[0-9a-f-]{36}\/reconcile)?\/?$/i.test((request.url??'').split('?')[0]))exactAssignmentJson(bytes);
}
export function parseAssignmentOutcome(bytes: Buffer, work: AssignmentWork): AssignmentOutcome {
  try {
    const result=assignmentOutcomeSchema.parse(exactAssignmentJson(bytes));
    if(Object.keys(work).some(key=>result.work[key as keyof AssignmentWork]!==work[key as keyof AssignmentWork]))throw Error();
    return result;
  }catch{throw new ServiceUnavailableException({code:'ASSIGNMENT_UNAVAILABLE'});}
}
// A future HTTP adapter must stream-cap its response at 8192 bytes before using
// parseAssignmentOutcome; object ports cannot claim byte-level duplicate detection.
export async function boundedAssignmentCall<T>(run:(signal:AbortSignal)=>Promise<T>,timeoutMs:number):Promise<T> {
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>3000)throw new ServiceUnavailableException({code:'ASSIGNMENT_UNAVAILABLE'});
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{return await new Promise<T>((resolve,reject)=>{
    const abort=()=>reject(new ServiceUnavailableException({code:'ASSIGNMENT_UNAVAILABLE'}));
    const work=Promise.resolve().then(()=>{controller.signal.throwIfAborted();return run(controller.signal);});
    work.then(v=>{controller.signal.removeEventListener('abort',abort);resolve(v);},()=>{controller.signal.removeEventListener('abort',abort);abort();});
    controller.signal.addEventListener('abort',abort,{once:true});
  });}finally{clearTimeout(timer);controller.abort();}
}
