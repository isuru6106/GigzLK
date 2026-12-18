// Pure canonical wire validation shared by native Chat, BFF and browser projections.
// No runtime authority, credentials, Nest or Socket.IO dependency.
export interface NativeChatMessage {
  sequence: string;
  sender_id: string;
  body: string | null;
  created_at: string;
  deleted?: true;
}
export function validChatText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.isWellFormed() &&
    [...value].length<=4000 && !value.includes('\0');
}
export function parseNativeChatMessage(value: unknown): NativeChatMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid Chat message');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !['sequence', 'sender_id', 'body', 'created_at', 'deleted'].includes(k)) ||
      !['sequence', 'sender_id', 'body', 'created_at'].every(k => Object.hasOwn(v,k)) ||
      typeof v.sequence !== 'string' || !/^[1-9][0-9]{0,18}$/.test(v.sequence) ||
      BigInt(v.sequence) > BigInt('9223372036854775807') ||
      typeof v.sender_id !== 'string' || !/^[^\s\x00-\x1f\x7f]{1,200}$/.test(v.sender_id) ||
      typeof v.created_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.created_at) ||
      !Number.isFinite(Date.parse(v.created_at)) || new Date(v.created_at).toISOString() !== v.created_at ||
      (Object.hasOwn(v,'deleted') && v.deleted !== true) ||
      (v.deleted === true && v.body !== null) ||
      (v.body !== null && !validChatText(v.body)))
    throw Error('Invalid Chat message');
  return {sequence:v.sequence,sender_id:v.sender_id,body:v.body as string|null,created_at:v.created_at,
    ...(v.body === null ? {deleted:true as const} : {})};
}
