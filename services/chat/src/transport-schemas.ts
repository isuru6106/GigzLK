import { z } from "zod";
import { parseNativeChatMessage, validChatText } from "./message-contract";

// Versioned transport proposal; installing schemas grants no business authority.
export const JoinSchema = z.strictObject({ conversationId: z.uuid() });
export const SendSchema = JoinSchema.extend({
  requestId: z.uuid(),
  text: z
    .string()
    .refine(
      validChatText,
    ),
});
export const NotificationPushSchema = z.strictObject({
  notificationId: z.uuid(),
  // Content-free invalidation: retrieve content through separately authorized HTTP.
  kind: z.literal("INBOX_CHANGED"),
});
export const HistoryQuerySchema = z.strictObject({
  after: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,18})$/)
    .refine((value) => BigInt(value) <= 9223372036854775807n)
    .default("0"),
});
export const SocketEvents = Object.freeze({
  join: "chat:join",
  message: "chat:message",
  notification: "notification:push",
});
export const MessageSchema = z.strictObject({
  sequence: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .refine((value) => BigInt(value) <= 9223372036854775807n),
  sender_id: z.string().min(1).max(200),
  // Content is absent after retained moderation. Null never permits a send.
  body: SendSchema.shape.text.nullable(),
  deleted: z.literal(true).optional(),
  created_at: z.iso.datetime({ offset: true }),
}).superRefine((value, context) => {
  try { parseNativeChatMessage(value); }
  catch { context.addIssue({code:"custom",message:"Invalid canonical Chat message"}); }
}).transform(parseNativeChatMessage);
export const MessageEventSchema = JoinSchema.extend({ message: MessageSchema });
export type JoinRequest = z.infer<typeof JoinSchema>;
export type SendRequest = z.infer<typeof SendSchema>;
export type NotificationPush = z.infer<typeof NotificationPushSchema>;
export type MessageEvent = z.infer<typeof MessageEventSchema>;
