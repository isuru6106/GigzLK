import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { learningTicketSchema } from './delegation-bridge';
import { localCheck } from './runtime-boundary';

const ref = z.string().regex(/^[\x21-\x7e]{1,255}$/), positive = z.number().int().safe().positive();
const hash = z.string().regex(/^[a-f0-9]{64}$/), uuid = z.string().uuid();
const control = z.object({authorityId: ref, restoreEpoch: uuid, revision: positive, issuedAt: z.number().int().safe().nonnegative(), expiresAt: positive, state: z.enum(['CURRENT', 'REVOKED'])}).strict();
export const learningCompositionStateSchema = z.object({
  schemaVersion: z.literal(1), control, registration: learningTicketSchema.shape.registration,
  approval: z.object({state: z.enum(['PENDING', 'APPROVED', 'REVOKED']), reference: z.string().regex(/^approval:[a-z0-9_-]{1,64}$/),
    notBeforeMs: z.number().int().safe().nonnegative(), expiresAtMs: positive, issuerRecordId: ref, issuerVersion: positive,
    grantIssuer: ref, grantIssuerVersion: positive, approvedKids: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)).min(1).max(32)}).strict(),
  activation: z.object({state: z.enum(['DISABLED', 'REVIEWED']), environment: z.literal('REVIEWED_NON_PRODUCTION')}).strict(),
  custody: z.object({state: z.enum(['ENABLED', 'FENCED']), namespaceId: ref, bffEpoch: ref}).strict(),
  audit: z.object({operationId: uuid, operatorRef: z.string().regex(/^operator:[a-z0-9_-]{1,64}$/),
    reason: z.enum(['INITIALIZE', 'REVIEW', 'REFRESH', 'REVOKE', 'FENCE']), previousDigest: hash.nullable()}).strict(),
}).strict();
export type LearningCompositionState = Readonly<z.infer<typeof learningCompositionStateSchema>>;
const headSchema = z.object({authorityId: ref, restoreEpoch: uuid, revision: positive, digest: hash}).strict();
export type LearningCompositionHead = Readonly<z.infer<typeof headSchema>>;
/** Independent protected checkpoint, NOT part of application backup/restore.
 * All callbacks must be synchronous, bounded and return no permissive booleans.
 * readCurrent/requireCurrent are local non-IO checks usable under domain locks.
 * CAS is the durable atomic publication point; rejection/uncertainty never grants
 * replacement identity. No accepting implementation or credentials are supplied.
 */
export interface LearningCompositionProtection {
  readCurrent(): unknown;
  requireCurrent(head: LearningCompositionHead): void;
  requireStorageSecurity(directory: string): void;
  requirePublish(state: LearningCompositionState, expected: LearningCompositionHead | null): void;
  compareAndSwap(expected: LearningCompositionHead | null, next: LearningCompositionHead): boolean;
  // Must make prior immutable-file directory entries durable or throw. Windows
  // requires a separately reviewed implementation; no no-op fallback is provided.
  syncDirectory(directory: string): void;
}
export type LearningCompositionStorageSettings = Readonly<{directory: string; authorityId: string; restoreEpoch: string; maxRecords: number; maxOperationMs: number}>;
export type VerifiedLearningComposition = Readonly<{state: LearningCompositionState; head: LearningCompositionHead; assertCurrent(): void}>;
const verifiedCaptures = new WeakSet<object>();
export function requireVerifiedLearningComposition(value: VerifiedLearningComposition): void {if(!verifiedCaptures.has(value))throw unavailable();value.assertCurrent();}
const unavailable = () => new ServiceUnavailableException({code: 'AUTH_UNAVAILABLE'});
function sync<T>(value: T): T {if(value && typeof (value as {then?: unknown}).then === 'function') {void Promise.resolve(value).catch(()=>{}); throw unavailable();} return value;}
function frozen<T>(value: T): T {if(value && typeof value === 'object') {for(const child of Object.values(value)) frozen(child); Object.freeze(value);} return value;}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Explicit storage/operator capability only. Never imported by normal startup. */
export function openLearningCompositionStorage(input: LearningCompositionStorageSettings, protection: LearningCompositionProtection) {
  const s = Object.freeze({...input});
  const p = protection;
  if (!p || ['readCurrent','requireCurrent','requireStorageSecurity','requirePublish','compareAndSwap','syncDirectory'].some(k=>typeof p[k as keyof LearningCompositionProtection] !== 'function') ||
      typeof s.directory !== 'string' || !isAbsolute(s.directory) || resolve(s.directory) !== s.directory || /^(\\\\|\/\/)/.test(s.directory) ||
      !ref.safeParse(s.authorityId).success || !uuid.safeParse(s.restoreEpoch).success ||
      !Number.isInteger(s.maxRecords) || s.maxRecords < 1 || s.maxRecords > 1024 ||
      !Number.isInteger(s.maxOperationMs) || s.maxOperationMs < 1 || s.maxOperationMs > 1000) throw unavailable();
  const read = p.readCurrent.bind(p), requireCurrent = p.requireCurrent.bind(p), security = p.requireStorageSecurity.bind(p),
    publishAllowed = p.requirePublish.bind(p), cas = p.compareAndSwap.bind(p), syncDirectory = p.syncDirectory.bind(p);
  let quarantined = false;
  const budget = () => {const end = performance.now() + s.maxOperationMs; return () => {if(quarantined || performance.now() >= end) throw unavailable();};};
  const directory = () => {localCheck(()=>security(s.directory)); const d = lstatSync(s.directory);
    if (!d.isDirectory() || d.isSymbolicLink() || relative(s.directory,realpathSync(s.directory)) !== '') throw unavailable();
    if(process.platform !== 'win32' && (d.mode & 0o077) !== 0) throw unavailable();
  };
  const head = (): LearningCompositionHead | null => {
    const raw = sync(read()); if(raw === null) return null;
    const h = frozen(headSchema.parse(raw)); if(h.authorityId !== s.authorityId || h.restoreEpoch !== s.restoreEpoch) throw unavailable(); return h;
  };
  const current = (expected: LearningCompositionHead) => {
    const check = budget(); check(); const actual = head();
    if(!isDeepStrictEqual(actual,expected)) throw unavailable();
    localCheck(()=>requireCurrent(expected)); check();
    if(!isDeepStrictEqual(head(),expected)) throw unavailable(); check();
  };
  const load = (h: LearningCompositionHead): LearningCompositionState => {
    const file = join(s.directory,h.digest+'.json'), stat = lstatSync(file);
    if(!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 32768) throw unavailable();
    const fd = openSync(file,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); let bytes: Buffer;
    try {const actual=fstatSync(fd);if(!actual.isFile()||actual.nlink!==1||actual.size>32768)throw unavailable();
      const bound = Buffer.alloc(32769); const count = readSync(fd,bound,0,bound.length,0);
      if(count > 32768) throw unavailable(); bytes = bound.subarray(0,count);
    } finally {closeSync(fd);}
    if(digest(bytes) !== h.digest) throw unavailable();
    const state = frozen(learningCompositionStateSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))));
    if(JSON.stringify(state) !== bytes.toString('utf8') || state.control.revision !== h.revision || state.control.authorityId !== h.authorityId ||
      state.control.restoreEpoch !== h.restoreEpoch || state.registration.restoreEpoch !== h.restoreEpoch || new Set(state.approval.approvedKids).size !== state.approval.approvedKids.length ||
      state.control.expiresAt <= state.control.issuedAt || state.control.expiresAt-state.control.issuedAt > 30000 || state.approval.expiresAtMs <= state.approval.notBeforeMs) throw unavailable();
    return state;
  };
  const inspect = () => {const check=budget();check();directory();check();const h=head();if(!h)throw unavailable();current(h);const state=load(h);check();current(h);check();return {state,head:h};};
  return Object.freeze({
    inspect(): Readonly<{state:LearningCompositionState;head:LearningCompositionHead}> {try{return frozen(inspect());}catch{throw unavailable();}},
    capture(): VerifiedLearningComposition {
      try {
        const value=inspect(); const assertCurrent=()=>{try{current(value.head);const c=value.state.control,now=Date.now();
          if(c.state!=='CURRENT'||c.issuedAt>now||c.expiresAt<=now||now-c.issuedAt>30000)throw unavailable();}catch{throw unavailable();}};
        assertCurrent(); const captured=Object.freeze({...value,assertCurrent});verifiedCaptures.add(captured);return captured;
      }catch{throw unavailable();}
    },
    // Separately authorized operator path, not a bridge or startup capability.
    publish(expected: LearningCompositionHead | null, inputState: LearningCompositionState): LearningCompositionHead {
      let uncertain=false;
      try {
        const check=budget();check();directory();check();const previous=head();
        if(!isDeepStrictEqual(previous,expected))throw unavailable();
        const state=frozen(learningCompositionStateSchema.parse(inputState)),c=state.control;
        if(c.authorityId!==s.authorityId||c.restoreEpoch!==s.restoreEpoch||state.registration.restoreEpoch!==s.restoreEpoch||
          c.expiresAt<=c.issuedAt||c.expiresAt-c.issuedAt>30000||state.approval.expiresAtMs<=state.approval.notBeforeMs||new Set(state.approval.approvedKids).size!==state.approval.approvedKids.length)throw unavailable();
        if(previous){current(previous);const prior=load(previous);if(prior.control.state==='REVOKED'||c.revision!==previous.revision+1||state.audit.previousDigest!==previous.digest||c.issuedAt<prior.control.issuedAt)throw unavailable();}
        else if(c.revision!==1||state.audit.previousDigest!==null||state.audit.reason!=='INITIALIZE')throw unavailable();
        localCheck(()=>publishAllowed(state,previous));check();
        const bytes=Buffer.from(JSON.stringify(state));if(bytes.length>32768)throw unavailable();
        const next=frozen(headSchema.parse({authorityId:s.authorityId,restoreEpoch:s.restoreEpoch,revision:c.revision,digest:digest(bytes)}));
        const file=join(s.directory,next.digest+'.json');
        if(existsSync(file)){load(next);}
        else {
          if(readdirSync(s.directory).length>=s.maxRecords)throw unavailable();
          const fd=openSync(file,'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
        }
        // Re-validate the staged immutable record and flush before the separate
        // checkpoint's atomic CAS. Orphans remain counted; no automatic GC.
        load(next);localCheck(()=>syncDirectory(s.directory));check();localCheck(()=>publishAllowed(state,previous));check();
        uncertain=true;const accepted=sync(cas(previous,next));if(accepted!==true)throw unavailable();
        check();current(next);check();uncertain=false;return next;
      }catch{if(uncertain)quarantined=true;throw unavailable();}
    },
  });
}
export type LearningCompositionStorage = ReturnType<typeof openLearningCompositionStorage>;
