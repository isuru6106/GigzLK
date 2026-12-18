// Canonical implemented HTTP contracts only. No authority or runtime enablement.
import { isDomain, domainSpec, domainProject, type DomainInputs, type DomainOutputs } from './owner-contracts.ts';
import { isOwnerAction, actionSpec, actionProject, type OwnerActionInputs, type OwnerActionOutputs } from './owner-actions.ts';
import { parseNativeChatMessage, validChatText } from '../../services/chat/src/message-contract.ts';
import { validateJobFilters, type JobListInput } from './job-filters.ts';
export type JobView = Readonly<{ id: string; title: string; description: string; budgetMinor: number; state: 'OPEN' | 'CLOSED'; revision: number; publishedAt: string }>;
export type PaymentView = Readonly<{ paymentId: string; assignmentId: string; grossMinor: string; currency: string; fundedAt: string | null; approvedAt: string | null; releasedAt: string | null; holdActive: boolean; version: number }>;
export type MessageView = Readonly<{ sequence: string; senderId: string; text: string | null; createdAt: string; deleted?: true }>;
export type AssignmentView = Readonly<{ assignmentId: string; contractId: string; state: 'CONTRACT_ACCEPTED'; revision: number; acceptedContractRevision: number }>;
export type Inputs = {
  'auth.check': { accessToken: string };
  'jobs.list': JobListInput;
  'jobs.read': { id: string };
  'jobs.publish': { requestId: string; title: string; description: string; budgetMinor: number };
  'jobs.apply': { id: string; message: string };
  'contracts.assignment': { id: string };
  'payments.read': { id: string };
  'payments.approve': { id: string; idempotencyKey: string };
  'chat.open': { assignmentId: string };
  'chat.history': { id: string; after?: string };
  'chat.send': { id: string; requestId: string; text: string };
} & DomainInputs & OwnerActionInputs;
export type Outputs = {
  'auth.check': { status: 'ACTIVE'; audience: 'marketplace'; sessionId: string };
  'jobs.list': { items: JobView[]; nextCursor: string | null };
  'jobs.read': JobView; 'jobs.publish': JobView;
  'jobs.apply': { id: string; jobId: string; state: string; revision: number };
  'contracts.assignment': AssignmentView;
  'payments.read': PaymentView; 'payments.approve': PaymentView;
  'chat.open': { conversationId: string }; 'chat.history': MessageView[]; 'chat.send': MessageView;
} & DomainOutputs & OwnerActionOutputs;
export type Operation = keyof Inputs;
export type Service = 'auth' | 'marketplace' | 'contracts' | 'payments' | 'chat' | 'operations' | 'learning' | 'crew' | 'disputes';
export class WireError extends Error {
  readonly status: number;
  constructor(status = 503) { super('Service operation unavailable'); this.status = status; }
}
export const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const record = (v: unknown): Record<string, unknown> => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new WireError(); return v as Record<string, unknown>; };
const str = (v: unknown, max = 4000): string => { if (typeof v !== 'string' || v.length > max || /[\u0000]/.test(v)) throw new WireError(); return v; };
const id = (v: unknown): string => { if (!uuid(v)) throw new WireError(); return v; };
const num = (v: unknown): number => { if (!Number.isSafeInteger(v) || (v as number) < 1 || (v as number) > 2147483647) throw new WireError(); return v as number; };
const paymentVersion = (v: unknown): number => { if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > 2147483647) throw new WireError(); return v as number; };
const date = (v: unknown): string => { const s = str(v, 30); if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) || !Number.isFinite(Date.parse(s))) throw new WireError(); return s; };
const chatText = (v: unknown): string => { if (!validChatText(v)) throw new WireError(); return v; };
function job(value: unknown): JobView {
  const v = record(value); if (!['OPEN', 'CLOSED'].includes(String(v.state))) throw new WireError();
  return { id: id(v.id), title: str(v.title, 120), description: str(v.description), budgetMinor: num(v.budgetMinor), state: v.state as JobView['state'], revision: num(v.revision), publishedAt: date(v.publishedAt) };
}
function payment(value: unknown): PaymentView {
  const v = record(value); if (typeof v.holdActive !== 'boolean' || typeof v.grossMinor !== 'string' || !/^[0-9]{1,30}$/.test(v.grossMinor) || typeof v.currency !== 'string' || !/^[A-Z]{3}$/.test(v.currency)) throw new WireError();
  return { paymentId: id(v.paymentId), assignmentId: id(v.assignmentId), grossMinor: v.grossMinor, currency: v.currency, holdActive: v.holdActive, version: paymentVersion(v.version),
    fundedAt: v.fundedAt === null ? null : date(v.fundedAt), approvedAt: v.approvedAt === null ? null : date(v.approvedAt), releasedAt: v.releasedAt === null ? null : date(v.releasedAt) };
}
function message(value: unknown): MessageView {
  try {
    const v = parseNativeChatMessage(value);
    return { sequence: v.sequence, senderId: v.sender_id, text: v.body, createdAt: v.created_at,
      ...(v.deleted ? {deleted:true as const} : {}) };
  } catch { throw new WireError(); }
}
export function project<O extends Operation>(operation: O, value: unknown, input: Inputs[O]): Outputs[O] {
  if (isOwnerAction(operation)) return actionProject(operation, value, input as OwnerActionInputs[keyof OwnerActionInputs]) as Outputs[O];
  if (isDomain(operation)) return domainProject(operation, value, input as DomainInputs[keyof DomainInputs]) as Outputs[O];
  let output: unknown;
  if (operation === 'auth.check') { const v = record(value); if (v.status !== 'ACTIVE' || v.audience !== 'marketplace') throw new WireError(); output = { status: 'ACTIVE', audience: 'marketplace', sessionId: id(v.sessionId) }; }
  else if (operation === 'jobs.list') { const v = record(value); if (!Array.isArray(v.items) || v.items.length > 100) throw new WireError(); output = { items: v.items.map(job), nextCursor: v.nextCursor === null ? null : id(v.nextCursor) }; }
  else if (['jobs.read', 'jobs.publish'].includes(operation)) { const v = job(value); if ('id' in input && v.id !== input.id) throw new WireError(); output = v; }
  else if (operation === 'jobs.apply') { const v = record(value); if (!('id' in input) || v.jobId !== input.id) throw new WireError(); output = { id: id(v.id), jobId: id(v.jobId), state: str(v.state, 40), revision: num(v.revision) }; }
  else if (operation === 'contracts.assignment') { const v = record(value); if (!('id' in input) || v.assignmentId !== input.id || v.state !== 'CONTRACT_ACCEPTED') throw new WireError(); output = { assignmentId: id(v.assignmentId), contractId: id(v.contractId), state: 'CONTRACT_ACCEPTED', revision: num(v.revision), acceptedContractRevision: num(v.acceptedContractRevision) }; }
  else if (operation.startsWith('payments.')) { const v = payment(value); if (!('id' in input) || v.paymentId !== input.id) throw new WireError(); output = v; }
  else if (operation === 'chat.open') output = { conversationId: id(record(value).conversationId) };
  else if (operation === 'chat.history') { if (!Array.isArray(value) || value.length > 50) throw new WireError(); output = value.map(message); }
  else output = message(value);
  return output as Outputs[O];
}
export function requestSpec<O extends Operation>(operation: O, input: Inputs[O]) {
  if (isOwnerAction(operation)) return actionSpec(operation, input as OwnerActionInputs[keyof OwnerActionInputs]);
  if (isDomain(operation)) return domainSpec(operation, input as DomainInputs[keyof DomainInputs]);
  const v = record(input); let service: Service, path: string, body: unknown; const headers: Record<string, string> = {};
  const keys: Partial<Record<Operation, string[]>> = {
    'auth.check': ['accessToken'],
    'jobs.list': ['q', 'after', 'limit', 'category', 'location', 'minPay', 'maxPay', 'shiftType', 'sort'], 'jobs.read': ['id'], 'jobs.publish': ['requestId', 'title', 'description', 'budgetMinor'], 'jobs.apply': ['id', 'message'],
    'contracts.assignment': ['id'], 'payments.read': ['id'], 'payments.approve': ['id', 'idempotencyKey'], 'chat.open': ['assignmentId'], 'chat.history': ['id', 'after'], 'chat.send': ['id', 'requestId', 'text'],
  };
  if (!keys[operation] || Object.keys(v).some(k => !keys[operation]!.includes(k))) throw new WireError(400);
  try {
    if (operation === 'auth.check') { service = 'auth'; path = '/internal/v1/auth/session/check'; const accessToken = str(v.accessToken, 4096); if (!/^[\x21-\x7e]+$/.test(accessToken)) throw Error(); body = { accessToken }; }
    else if (operation.startsWith('jobs.')) {
      service = 'marketplace'; path = '/internal/v1/marketplace/jobs';
      if (operation === 'jobs.list') {
        validateJobFilters(v as JobListInput);
        const q = new URLSearchParams(); if (v.q !== undefined) q.set('q', str(v.q, 120)); if (v.after !== undefined) q.set('after', id(v.after)); if (v.limit !== undefined) { const n = num(v.limit); if (n > 100) throw Error(); q.set('limit', String(n)); }
        for(const key of ['category','location','shiftType','sort'] as const) if(v[key] !== undefined) q.set(key,String(v[key]));
        if(v.minPay !== undefined) q.set('minBudgetMinor',String(v.minPay));
        if(v.maxPay !== undefined) q.set('maxBudgetMinor',String(v.maxPay));
        if (q.size) path += '?' + q;
      }
      else if (operation === 'jobs.publish') { body = { requestId: id(v.requestId), title: str(v.title, 120), description: str(v.description), budgetMinor: num(v.budgetMinor) }; }
      else { path += '/' + id(v.id); if (operation === 'jobs.apply') { path += '/applications'; body = { message: str(v.message, 2000) }; } }
    } else if (operation === 'contracts.assignment') { service = 'contracts'; path = '/internal/v1/contracts/assignments/' + id(v.id); }
    else if (operation.startsWith('payments.')) { service = 'payments'; path = '/api/v1/payments/' + id(v.id); if (operation === 'payments.approve') { const key = str(v.idempotencyKey, 128); if (!/^[\x21-\x7e]{1,128}$/.test(key)) throw Error(); headers['idempotency-key'] = key; path += '/approve'; body = {}; } }
    else { service = 'chat'; path = '/internal/v1/chat/conversations'; if (operation === 'chat.open') body = { assignmentId: id(v.assignmentId) };
      else { path += '/' + id(v.id) + '/messages'; if (operation === 'chat.history') { const after = v.after ?? '0'; if (typeof after !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(after) || BigInt(after) > BigInt('9223372036854775807')) throw Error(); path += '?after=' + after; }
        else body = { requestId: id(v.requestId), text: chatText(v.text) }; } }
  } catch { throw new WireError(400); }
  return Object.freeze({ service, path, method: body === undefined ? 'GET' : 'POST', body, headers });
}
export function strictJson(source: string): unknown {
  const value: unknown = JSON.parse(source); const stack: { object: boolean; key: boolean; seen: Set<string> }[] = [];
  for (const match of source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\],:]/g)) {
    const token = match[0], top = stack.at(-1);
    if (token === '{' || token === '[') stack.push({ object: token === '{', key: token === '{', seen: new Set() });
    else if (token === '}' || token === ']') stack.pop();
    else if (token === ',' && top?.object) top.key = true;
    else if (token.startsWith('"') && top?.object && top.key) { const k = JSON.parse(token) as string; if (top.seen.has(k)) throw new WireError(); top.seen.add(k); top.key = false; }
  }
  return value;
}
