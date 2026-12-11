// Narrow user workflows from merged #308. No generic command/actor forwarding.
import { WireError, uuid } from './service-contracts.ts';
import { domainProject, type DomainSummary } from './owner-contracts.ts';
export type OwnerActionInputs = {
  'learning.enrol': { operationId: string; courseId: string; publishedRevision: number };
  'learning.acknowledge': { operationId: string; courseId: string; lessonId: string; expectedRevision: number };
  'crew.create': { operationId: string; crewId: string; name: string };
  'crew.join': { operationId: string; crewId: string };
  'disputes.open': { operationId: string; correlationId: string; assignmentId: string; reasonCode: string; description: string };
};
export type OwnerAction = keyof OwnerActionInputs;
export type OwnerActionOutputs = { [K in OwnerAction]: DomainSummary };
export const isOwnerAction = (v: string): v is OwnerAction => ['learning.enrol', 'learning.acknowledge', 'crew.create', 'crew.join', 'disputes.open'].includes(v);
const id = (v: unknown): string => { if (!uuid(v)) throw new WireError(400); return v; };
const text = (v: unknown, max: number): string => { if (typeof v !== 'string' || !v.trim() || v.length > max || v.includes(String.fromCharCode(0))) throw new WireError(400); return v; };
const number = (v: unknown): number => { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) >= 2147483647) throw new WireError(400); return v as number; };
export function actionSpec(operation: OwnerAction, value: OwnerActionInputs[OwnerAction]) {
  const v = value as unknown as Record<string, unknown>;
  const allowed = operation === 'learning.enrol' ? ['operationId', 'courseId', 'publishedRevision'] : operation === 'learning.acknowledge' ? ['operationId', 'courseId', 'lessonId', 'expectedRevision'] : operation === 'crew.create' ? ['operationId', 'crewId', 'name'] : operation === 'crew.join' ? ['operationId', 'crewId'] : ['operationId', 'correlationId', 'assignmentId', 'reasonCode', 'description'];
  if (!v || Object.keys(v).length !== allowed.length || Object.keys(v).some(k => !allowed.includes(k))) throw new WireError(400);
  const headers: Record<string, string> = { 'idempotency-key': id(v.operationId) };
  let body: Record<string, unknown>, path: string, service: 'learning' | 'crew' | 'disputes';
  if (operation === 'learning.enrol' || operation === 'learning.acknowledge') {
    service = 'learning'; path = '/api/v1/learning/enrolments/commands';
    body = operation === 'learning.enrol' ? { action: 'ENROL', courseId: id(v.courseId), publishedRevision: number(v.publishedRevision) } : { action: 'ACKNOWLEDGE', courseId: id(v.courseId), expectedRevision: number(v.expectedRevision), lessonId: id(v.lessonId) };
  } else if (operation === 'crew.create' || operation === 'crew.join') {
    service = 'crew'; path = '/api/v1/crew/groups/commands'; body = operation === 'crew.create' ? { action: 'CREATE_CREW', crewId: id(v.crewId), name: text(v.name, 200) } : { action: 'JOIN_CREW', crewId: id(v.crewId) };
  } else { service = 'disputes'; path = '/api/v1/disputes'; headers['x-correlation-id'] = id(v.correlationId); body = { assignmentId: text(v.assignmentId, 200), reasonCode: text(v.reasonCode, 100), description: text(v.description, 4000) }; }
  return Object.freeze({ service, path, body, headers, method: 'POST' });
}
export function actionBrowserPath(operation: OwnerAction, input: OwnerActionInputs[OwnerAction]) {
  actionSpec(operation, input);
  if (operation === 'learning.enrol') return '/api/v1/learning/enrolments';
  if (operation === 'learning.acknowledge') return '/api/v1/learning/courses/' + (input as OwnerActionInputs['learning.acknowledge']).courseId + '/progress';
  if (operation === 'crew.create') return '/api/v1/crew/groups';
  if (operation === 'crew.join') return '/api/v1/crew/groups/' + (input as OwnerActionInputs['crew.join']).crewId + '/join';
  return '/api/v1/disputes';
}
export function actionRoute(method: string, parts: string[], query: URLSearchParams, payload: Record<string, unknown>): { operation: OwnerAction; input: OwnerActionInputs[OwnerAction] } | undefined {
  if (method !== 'POST') return;
  const path = parts.join('/'); let operation: OwnerAction | undefined;
  if (path === 'learning/enrolments') operation = 'learning.enrol';
  else if (/^learning\/courses\/[^/]+\/progress$/.test(path)) { if (payload.courseId !== parts[2]) throw new WireError(400); operation = 'learning.acknowledge'; }
  else if (path === 'crew/groups') operation = 'crew.create';
  else if (/^crew\/groups\/[^/]+\/join$/.test(path)) { if (payload.crewId !== parts[2]) throw new WireError(400); operation = 'crew.join'; }
  else if (path === 'disputes') operation = 'disputes.open';
  if (!operation) return; if (query.size) throw new WireError(400);
  return { operation, input: payload as OwnerActionInputs[OwnerAction] };
}
export function actionProject(operation: OwnerAction, value: unknown, input: OwnerActionInputs[OwnerAction]): DomainSummary {
  if (operation === 'learning.enrol' || operation === 'learning.acknowledge') return domainProject('learning.progress', value, { id: (input as OwnerActionInputs['learning.enrol']).courseId }) as DomainSummary;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WireError(); const v = value as Record<string, unknown>;
  if (operation.startsWith('crew.')) {
    if (v.crewId !== (input as OwnerActionInputs['crew.join']).crewId) throw new WireError();
    if (operation === 'crew.join') {
      if (!uuid(v.workerId) || v.membership !== 'JOINED' || v.acceptsWork !== false) throw new WireError();
      return { id: id(v.crewId), state: v.membership, revision: String(number(v.revision)) };
    }
    return { id: id(v.crewId), state: text(v.state, 100), revision: String(number(v.revision)) };
  }
  if (typeof v.version !== 'string' || !/^[1-9][0-9]{0,18}$/.test(v.version) || BigInt(v.version) > BigInt('9223372036854775807')) throw new WireError();
  return { id: id(v.caseId), state: text(v.status, 100), revision: v.version };
}
export function actionBrowserProject(value: unknown): DomainSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WireError(); const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !['id', 'state', 'revision', 'count', 'evidence'].includes(k)) || typeof v.revision !== 'string' || !/^[1-9][0-9]{0,18}$/.test(v.revision) || BigInt(v.revision) > BigInt('9223372036854775807')) throw new WireError();
  return { id: id(v.id), state: text(v.state, 100), revision: v.revision };
}
