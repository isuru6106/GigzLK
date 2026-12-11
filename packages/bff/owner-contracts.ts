// Read projections against owner draft revisions #306 ba5ef7c / #308 7967caf.
// No backend merge, accepting authority or mutation policy is implied.
import { uuid, WireError } from './service-contracts.ts';
export type DomainInputs = {
  'ops.schedules': { id: string; from: string; until: string };
  'learning.course': { id: string }; 'learning.progress': { id: string }; 'learning.badge': { id: string };
  'crew.members': { id: string }; 'crew.staffing': { id: string }; 'crew.assignment': { id: string };
  'disputes.read': { id: string }; 'disputes.history': { id: string; afterVersion?: string };
};
export type DomainSummary = Readonly<{ id: string; state: string; revision: string; title?: string; count?: number; evidence?: string }>;
export type ScheduleView = Readonly<{ id: string; assignmentId: string; startsAt: string; endsAt: string; timeZone: string; status: 'SCHEDULED' | 'CANCELLED'; version: string }>;
export type DomainOutputs = {
  'ops.schedules': { schedules: ScheduleView[] };
  'learning.course': DomainSummary; 'learning.progress': DomainSummary; 'learning.badge': DomainSummary;
  'crew.members': DomainSummary; 'crew.staffing': DomainSummary; 'crew.assignment': DomainSummary;
  'disputes.read': DomainSummary; 'disputes.history': { version: string; action: string; createdAt: string }[];
};
export type DomainOperation = keyof DomainInputs;
const operations: readonly string[] = ['ops.schedules', 'learning.course', 'learning.progress', 'learning.badge', 'crew.members', 'crew.staffing', 'crew.assignment', 'disputes.read', 'disputes.history'];
export const isDomain = (operation: string): operation is DomainOperation => operations.includes(operation);
const obj = (v: unknown): Record<string, unknown> => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new WireError(); return v as Record<string, unknown>; };
const text = (v: unknown, max = 200): string => { if (typeof v !== 'string' || !v || v.length > max || v.includes(String.fromCharCode(0))) throw new WireError(); return v; };
const id = (v: unknown): string => { if (!uuid(v)) throw new WireError(); return v; };
const revision = (v: unknown): string => { const s = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : text(v, 19); if (!/^[1-9][0-9]{0,18}$/.test(s) || BigInt(s) > BigInt('9223372036854775807')) throw new WireError(); return s; };
const instant = (v: unknown): string => { const s = text(v, 40); if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(s) || !Number.isFinite(Date.parse(s))) throw new WireError(); return s; };
export function domainSpec(operation: DomainOperation, input: DomainInputs[DomainOperation]) {
  const v = obj(input); const allowed = operation === 'ops.schedules' ? ['id', 'from', 'until'] : operation === 'disputes.history' ? ['id', 'afterVersion'] : ['id'];
  if (Object.keys(v).some(k => !allowed.includes(k))) throw new WireError(400);
  let path: string, service: 'operations' | 'learning' | 'crew' | 'disputes';
  try {
    const key = id(v.id);
    if (operation === 'ops.schedules') { const from = instant(v.from), until = instant(v.until), span = Date.parse(until) - Date.parse(from); if (span <= 0 || span > 93 * 86400000) throw Error(); service = 'operations'; path = `/internal/v1/operations/assignments/${key}/schedules?` + new URLSearchParams({ from, until }); }
    else if (operation.startsWith('learning.')) { service = 'learning'; path = operation === 'learning.badge' ? `/api/v1/learning/badges/${key}` : `/api/v1/learning/courses/${key}${operation === 'learning.progress' ? '/progress' : ''}`; }
    else if (operation.startsWith('crew.')) { service = 'crew'; path = operation === 'crew.members' ? `/api/v1/crew/groups/${key}/members` : operation === 'crew.staffing' ? `/api/v1/crew/staffing/${key}` : `/api/v1/crew/assignments/${key}`; }
    else { service = 'disputes'; path = `/api/v1/disputes/${key}`; if (operation === 'disputes.history') { const after = v.afterVersion ?? '0'; if (after !== '0') revision(after); path += '/history?' + new URLSearchParams({ afterVersion: String(after), limit: '25' }); } }
  } catch { throw new WireError(400); }
  return Object.freeze({ service, path, method: 'GET', body: undefined, headers: {} as Record<string, string> });
}
export function domainProject(operation: DomainOperation, value: unknown, input: DomainInputs[DomainOperation]): DomainOutputs[DomainOperation] {
  if (operation === 'ops.schedules') {
    const rows = obj(value).schedules; if (!Array.isArray(rows) || rows.length > 100) throw new WireError();
    return { schedules: rows.map(item => { const s = obj(item); if (s.assignmentId !== input.id || !['SCHEDULED', 'CANCELLED'].includes(String(s.status))) throw new WireError();
      return { id: id(s.id), assignmentId: id(s.assignmentId), startsAt: instant(s.startsAt), endsAt: instant(s.endsAt), timeZone: text(s.timeZone, 100), status: s.status as ScheduleView['status'], version: revision(s.version) }; }) };
  }
  if (operation === 'disputes.history') {
    if (!Array.isArray(value) || value.length > 100) throw new WireError();
    return value.map(item => { const v = obj(item); return { version: revision(v.version), action: text(v.action, 100), createdAt: instant(v.createdAt) }; });
  }
  const v = obj(value);
  const field = operation === 'learning.course' ? 'id' : operation === 'learning.progress' ? 'courseId' : operation === 'learning.badge' ? 'badgeId' : operation === 'crew.members' ? 'crewId' : operation === 'crew.staffing' ? 'requestId' : operation === 'crew.assignment' ? 'operationId' : 'caseId';
  if (v[field] !== input.id) throw new WireError();
  const state = text(v.state ?? v.status, 100), rev = revision(v.revision ?? v.assessmentVersion ?? v.version);
  const result: DomainSummary = { id: id(v[field]), state, revision: rev };
  if (operation === 'learning.course') { if (!Array.isArray(v.lessons) || v.lessons.length > 50) throw new WireError(); return { ...result, title: text(v.title), count: v.lessons.length, evidence: 'COURSE_CATALOG_ONLY' }; }
  if (operation === 'learning.progress') { if (!Array.isArray(v.acknowledgedLessons) || v.acknowledgedLessons.length > 50 || v.evidence !== 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT') throw new WireError(); return { ...result, count: v.acknowledgedLessons.length, evidence: 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT' }; }
  if (operation === 'learning.badge') return { ...result, evidence: 'PLATFORM_ASSESSMENT_ONLY_NOT_EXTERNAL_QUALIFICATION' };
  if (operation === 'crew.members') { if (!Array.isArray(v.members) || v.members.length > 100) throw new WireError(); return { ...result, count: v.members.length, evidence: 'MEMBER_COUNT_ONLY' }; }
  if (operation === 'crew.assignment') return { ...result, evidence: 'LOCAL_OPERATION_STATUS_ONLY' };
  return result; // No private notes, learner/worker identities, answer keys or payment decisions.
}
export function domainRoute(method: string, path: string[], query: URLSearchParams): { operation: DomainOperation; input: DomainInputs[DomainOperation] } | undefined {
  if (method !== 'GET') return;
  const joined = path.join('/'); let operation: DomainOperation | undefined, resource = path[2];
  if (/^operations\/assignments\/[^/]+\/schedules$/.test(joined)) operation = 'ops.schedules';
  else if (/^learning\/courses\/[^/]+$/.test(joined)) operation = 'learning.course';
  else if (/^learning\/courses\/[^/]+\/progress$/.test(joined)) operation = 'learning.progress';
  else if (/^learning\/badges\/[^/]+$/.test(joined)) operation = 'learning.badge';
  else if (/^crew\/groups\/[^/]+\/members$/.test(joined)) operation = 'crew.members';
  else if (/^crew\/staffing\/[^/]+$/.test(joined)) operation = 'crew.staffing';
  else if (/^crew\/assignments\/[^/]+$/.test(joined)) operation = 'crew.assignment';
  else if (/^disputes\/[^/]+$/.test(joined)) { operation = 'disputes.read'; resource = path[1]; }
  else if (/^disputes\/[^/]+\/history$/.test(joined)) { operation = 'disputes.history'; resource = path[1]; }
  if (!operation) return;
  const allowed = operation === 'ops.schedules' ? ['from', 'until'] : operation === 'disputes.history' ? ['afterVersion', 'limit'] : [];
  for (const key of query.keys()) if (!allowed.includes(key) || query.getAll(key).length !== 1) throw new WireError(400);
  if (query.has('limit') && query.get('limit') !== '25') throw new WireError(400);
  return { operation, input: { id: resource, ...(operation === 'ops.schedules' ? { from: query.get('from') ?? '', until: query.get('until') ?? '' } : operation === 'disputes.history' && query.has('afterVersion') ? { afterVersion: query.get('afterVersion')! } : {}) } };
}
export function domainBrowserProject(operation: DomainOperation, value: unknown, input: DomainInputs[DomainOperation]): DomainOutputs[DomainOperation] {
  if (operation === 'ops.schedules' || operation === 'disputes.history') return domainProject(operation, value, input);
  const v = obj(value); if (v.id !== input.id || Object.keys(v).some(k => !['id', 'state', 'revision', 'title', 'count', 'evidence'].includes(k))) throw new WireError();
  const base: DomainSummary = { id: id(v.id), state: text(v.state, 100), revision: revision(v.revision) };
  if (v.count !== undefined && (!Number.isSafeInteger(v.count) || (v.count as number) < 0 || (v.count as number) > 100)) throw new WireError();
  return { ...base, ...(v.title !== undefined ? { title: text(v.title) } : {}), ...(v.count !== undefined ? { count: v.count as number } : {}), ...(v.evidence !== undefined ? { evidence: text(v.evidence, 100) } : {}) };
}
