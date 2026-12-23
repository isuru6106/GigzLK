import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import {
  ChatService,
  UnavailableChatAuthority,
  type ChatAuthority,
  type ChatPrincipal,
} from "./chat";
import {
  JoinSchema,
  SendSchema,
  NotificationPushSchema,
  SocketEvents,
  MessageSchema,
} from "./transport-schemas";

export interface SocketAuthority {
  // Proof is opaque to the transport. A trusted adapter consumes admission once,
  // binds it to this socket, then rechecks mutable authority on every operation.
  admit(socket: Socket): Promise<ChatAuthority>;
  notification(
    principal: Readonly<ChatPrincipal>,
    notificationId: string,
  ): Promise<void>;
}
export class DeniedSocketAuthority implements SocketAuthority {
  async admit(): Promise<ChatAuthority> {
    await new UnavailableChatAuthority().verify();
    throw Error("Socket authority unavailable");
  }
  notification(): Promise<void> {
    return Promise.reject(Error("Notification authority unavailable"));
  }
}
type Reply = (value: unknown) => void;
type Service = Pick<ChatService, "history" | "send"> &
  Partial<Pick<ChatService, "authorizeDisclosure">>;
interface Binding {
  authority: ChatAuthority;
  principal: Readonly<ChatPrincipal>;
  service: Service;
  compound: boolean;
}

export class ChatSocketGateway {
  readonly io: Server;
  private readonly bindings = new Map<string, Binding>();
  constructor(
    server: HttpServer,
    private readonly authority: SocketAuthority,
    service: (authority: ChatAuthority) => Service,
    origins: readonly string[],
    private readonly healthy: () => boolean,
    private readonly redactionReady: () => void = () => { throw Error("Redaction transport unavailable"); },
  ) {
    this.io = new Server(server, {
      path: "/socket.io",
      transports: ["websocket"],
      maxHttpBufferSize: 32768,
      serveClient: false,
      perMessageDeflate: false,
      // No connection-state recovery: every reconnect must be admitted again.
      allowRequest: (request, done) =>
        done(
          null,
          healthy() &&
            typeof request.headers.origin === "string" &&
            origins.includes(request.headers.origin),
        ),
    });
    this.io.use((socket, next) => {
      void (async () => {
        if (!healthy()) throw Error("Unavailable");
        const bound = await authority.admit(socket);
        const identity = await bound.verify();
        if (!identity?.accountId || !identity.serviceId)
          throw Error("Unavailable");
        const principal = Object.freeze({
          accountId: identity.accountId,
          serviceId: identity.serviceId,
        });
        // Pin both service-level verification and resource checks to admission.
        // Never let ChatService take its own initial identity from a mutable
        // verifier: a gateway-only post-check can be too late after a commit.
        const verify = bound.verify.bind(bound);
        const requireConversation = bound.requireConversation.bind(bound);
        const requireAction = bound.requireAction?.bind(bound);
        const authorizeAction = bound.authorizeAction?.bind(bound);
        const same = (value: ChatPrincipal) => {
          if (
            !value ||
            value.accountId !== principal.accountId ||
            value.serviceId !== principal.serviceId
          )
            throw Error("Principal changed");
        };
        const pinned: ChatAuthority = Object.freeze({
          ...(authorizeAction
            ? {
                admittedPrincipal: principal,
                async authorizeAction(
                  supplied: ChatPrincipal,
                  id: string,
                  action: "OPEN" | "HISTORY" | "SEND",
                ) {
                  same(supplied);
                  if (!healthy()) throw Error("Unavailable");
                  const context = await authorizeAction(principal, id, action);
                  same(supplied);
                  if (!healthy()) throw Error("Unavailable");
                  return Object.freeze({
                    assignmentId: context.assignmentId,
                    workerId: context.workerId,
                    publisherId: context.publisherId,
                  });
                },
              }
            : {}),
          ...(requireAction
            ? {
                async requireAction(
                  supplied: ChatPrincipal,
                  assignmentId: string,
                  action: "OPEN" | "HISTORY" | "SEND",
                ) {
                  same(supplied);
                  same(await verify());
                  await requireAction!(principal, assignmentId, action);
                  same(await verify());
                },
              }
            : {}),
          async verify() {
            same(await verify());
            return principal;
          },
          async requireConversation(
            supplied: ChatPrincipal,
            assignmentId: string,
          ) {
            same(supplied);
            same(await verify());
            const context = await requireConversation(principal, assignmentId);
            same(await verify());
            return Object.freeze({
              assignmentId: context.assignmentId,
              workerId: context.workerId,
              publisherId: context.publisherId,
            });
          },
        });
        const execution = service(pinned);
        const compound =
          !!authorizeAction &&
          typeof execution.authorizeDisclosure === "function";
        this.bindings.set(socket.id, {
          authority: pinned,
          compound,
          principal,
          service: Object.freeze({
            ...(compound
              ? {
                  authorizeDisclosure:
                    execution.authorizeDisclosure!.bind(execution),
                }
              : {}),
            async history(...args: Parameters<Service["history"]>) {
              await pinned.verify();
              return execution.history(...args);
            },
            async send(...args: Parameters<Service["send"]>) {
              if (!compound) await pinned.verify();
              return execution.send(...args);
            },
          }),
        });
        next();
      })().catch(() => next(Error("SOCKET_ACCESS_DENIED")));
    });
    this.io.on("connection", (socket) => {
      let busy = false;
      socket.on("disconnect", () => this.bindings.delete(socket.id));
      const invoke = (
        run: (binding: Binding) => Promise<unknown>,
        ack: unknown,
        compoundSend = false,
        afterAck?: () => void,
      ) => {
        if (typeof ack !== "function") return;
        const reply = ack as Reply;
        if (busy) {
          reply({ ok: false, code: "SOCKET_BUSY" });
          return;
        }
        busy = true;
        void (async () => {
          const binding = this.bindings.get(socket.id);
          if (!binding) throw Error("Unavailable");
          const combined = compoundSend && binding.compound;
          if (!combined) await this.current(binding);
          else if (!this.healthy()) throw Error("Unavailable");
          const result = await run(binding);
          if (!combined) await this.current(binding);
          else if (!this.healthy() || this.bindings.get(socket.id) !== binding)
            throw Error("Unavailable");
          reply({ ok: true, data: result });
          // Fanout has independent current recipient checks, after the sender ACK.
          if (afterAck)
            setImmediate(() => {
              try {
                afterAck();
              } catch {
                socket.disconnect(true);
              }
            });
        })()
          .catch(() => {
            reply({ ok: false, code: "SOCKET_OPERATION_UNAVAILABLE" });
            // Failure/revocation never leaves a useful stale room membership.
            socket.disconnect(true);
          })
          .finally(() => {
            busy = false;
          });
      };
      socket.on(SocketEvents.join, (input: unknown, ack: unknown) =>
        invoke(async (binding) => {
          const { conversationId } = JoinSchema.parse(input);
          // history authorizes current membership, including an empty conversation.
          await binding.service.history(conversationId, "0");
          await this.current(binding);
          await socket.join("conversation:" + conversationId);
          return { conversationId };
        }, ack),
      );
      socket.on(SocketEvents.message, (input: unknown, ack: unknown) => {
        let committed: { conversationId: string; sequence: string } | undefined;
        invoke(
          async (binding) => {
            const { conversationId, requestId, text } = SendSchema.parse(input);
            if (!socket.rooms.has("conversation:" + conversationId))
              throw Error("Join required");
            const message = await binding.service.send(
              conversationId,
              requestId,
              text,
            );
            if (binding.compound)
              await binding.service.authorizeDisclosure!(
                conversationId,
                "SEND",
              );
            committed = { conversationId, sequence: message.sequence };
            return message;
          },
          ack,
          true,
          () => {
            if (!committed || !this.healthy()) return;
            void this.deliverConversation(
              committed.conversationId,
              committed.sequence,
            );
            this.io.serverSideEmit("internal:chat:available", committed);
          },
        );
      });
    });
    this.io.on("internal:chat:available", (input: unknown) => {
      if (!input || typeof input !== "object") return;
      const ref = input as Record<string, unknown>;
      if (
        !JoinSchema.safeParse({ conversationId: ref.conversationId }).success ||
        typeof ref.sequence !== "string" ||
        !/^[1-9][0-9]{0,18}$/.test(ref.sequence) ||
        BigInt(ref.sequence) > 9223372036854775807n
      )
        return;
      void this.deliverConversation(ref.conversationId as string, ref.sequence);
    });
    this.io.on("internal:notification:available", (input: unknown) => {
      const parsed = NotificationPushSchema.safeParse(input);
      if (parsed.success) void this.pushLocal(parsed.data);
    });
    // A distinct reference-only, acknowledged path cannot fall back to ordinary text.
    this.io.on("internal:chat:redaction", (input: unknown, reply: Reply) => {
      void (async () => {
        try {
          if (!input || typeof input !== "object" || Array.isArray(input) ||
              Object.keys(input).sort().join(",") !== "conversationId,sequence")
            throw Error("Redaction transport unavailable");
          const ref = input as Record<string, unknown>;
          const { conversationId } = JoinSchema.parse({conversationId:ref.conversationId});
          if (typeof ref.sequence !== "string" || !/^[1-9][0-9]{0,18}$/.test(ref.sequence) || BigInt(ref.sequence)>9223372036854775807n)
            throw Error("Redaction transport unavailable");
          this.redactionReady();
          await this.deliverConversation(conversationId, ref.sequence, () => {
            this.redactionReady();
            if (!this.healthy()) throw Error("Redaction transport unavailable");
          });
          this.redactionReady();
          if (!this.healthy()) throw Error("Redaction transport unavailable");
          if (typeof reply === "function") reply({ok:true});
        } catch {
          if (typeof reply === "function") reply({ok:false});
        }
      })();
    });
  }
  private async deliverConversation(conversationId: string, sequence: string, redaction?: () => void) {
    redaction?.();
    if (!this.healthy()) return;
    for (const [id, binding] of this.bindings) {
      const socket = this.io.sockets.sockets.get(id);
      if (!socket?.rooms.has("conversation:" + conversationId)) continue;
      try {
        await this.current(binding);
        const rows = await binding.service.history(
          conversationId,
          (BigInt(sequence) - 1n).toString(),
        );
        const found = rows.find((row) => row.sequence === sequence);
        const message = redaction ? MessageSchema.parse(found && {
          ...found,
          created_at: found.created_at instanceof Date ? found.created_at.toISOString() : found.created_at,
        }) : found;
        if (redaction && (!message || message.body !== null || message.deleted !== true))
          throw Error("Redaction projection unavailable");
        await this.current(binding);
        redaction?.();
        if (message && socket.connected)
          socket.emit(SocketEvents.message, { conversationId, message });
      } catch {
        socket.disconnect(true);
        if (redaction) throw Error("Redaction transport unavailable");
      }
    }
  }
  private async current(binding: Binding) {
    if (!this.healthy()) throw Error("Redis unavailable");
    const now = await binding.authority.verify();
    if (
      now.accountId !== binding.principal.accountId ||
      now.serviceId !== binding.principal.serviceId
    )
      throw Error("Principal changed");
  }
  // Trusted durable-redaction handoff, not a client event. Recipients receive
  // only their freshly authorized DB projection, never a supplied message body.
  async invalidateConversation(reference: { conversationId: string; sequence: string }, assertCurrent: () => void = () => {}): Promise<void> {
    try {
      const check = () => { this.redactionReady(); assertCurrent(); if (!this.healthy()) throw Error("Redaction transport unavailable"); };
      check();
      const { conversationId } = JoinSchema.parse({conversationId: reference.conversationId});
      const sequence = reference.sequence;
      if (!/^[1-9][0-9]{0,18}$/.test(sequence) || BigInt(sequence)>9223372036854775807n || !this.healthy())
        throw Error("Redaction transport unavailable");
      await this.deliverConversation(conversationId,sequence,check);
      check();
      const responses: unknown[] = await this.io.serverSideEmitWithAck("internal:chat:redaction", {conversationId,sequence});
      check();
      if (responses.some(value => !value || typeof value !== "object" ||
          Object.keys(value).length !== 1 || !("ok" in value) || value.ok !== true))
        throw Error("Redaction transport unavailable");
    } catch { throw Error("Redaction transport unavailable"); }
  }
  // Trusted application composition only, not a client event or HTTP publish API.
  async push(notification: unknown): Promise<number> {
    const payload = NotificationPushSchema.parse(notification);
    if (!this.healthy()) throw Error("Redis unavailable");
    this.io.serverSideEmit("internal:notification:available", payload);
    return this.pushLocal(payload);
  }
  private async pushLocal(
    payload: ReturnType<typeof NotificationPushSchema.parse>,
  ): Promise<number> {
    let sent = 0;
    for (const [id, binding] of this.bindings) {
      try {
        await this.authority.notification(
          binding.principal,
          payload.notificationId,
        );
        await this.current(binding);
        const socket = this.io.sockets.sockets.get(id);
        if (socket?.connected) {
          socket.emit(SocketEvents.notification, payload);
          sent++;
        }
      } catch {
        /* No recipient permission means no disclosure. */
      }
    }
    return sent;
  }
  close(): Promise<void> {
    return new Promise((resolve) => {
      this.io.close(() => resolve());
    });
  }
}

export async function connectSocketRedis(url: string) {
  const parsed = new URL(url);
  if (!["redis:", "rediss:"].includes(parsed.protocol))
    throw Error("Invalid Redis URL");
  const pub = createClient({
    url,
    socket: { connectTimeout: 2000, reconnectStrategy: false },
  });
  const sub = pub.duplicate();
  let failed = false;
  // Avoid credential/payload logging. Dependency loss disables business traffic.
  pub.on("error", () => {
    failed = true;
  });
  sub.on("error", () => {
    failed = true;
  });
  // The Redis adapter intentionally does not await these commands. Catch their
  // rejections and latch readiness off so a mid-publish disconnect cannot cause
  // an unhandled rejection or silently continue local business delivery.
  const detached = new Set([
    "publish",
    "pSubscribe",
    "subscribe",
    "pUnsubscribe",
    "unsubscribe",
  ]);
  const guarded = (client: typeof pub) =>
    new Proxy(client, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        if (typeof key !== "string" || !detached.has(key))
          return value.bind(target);
        return (...args: unknown[]) => {
          try {
            return Promise.resolve(Reflect.apply(value, target, args)).catch(
              () => {
                failed = true;
                return 0;
              },
            );
          } catch {
            failed = true;
            return Promise.resolve(0);
          }
        };
      },
    });
  try {
    await Promise.all([pub.connect(), sub.connect()]);
  } catch {
    if (pub.isOpen) pub.destroy();
    if (sub.isOpen) sub.destroy();
    throw Error("Socket Redis unavailable");
  }
  return {
    adapter: createAdapter(guarded(pub), guarded(sub), {
      key: "gigzlk:chat:socketio:v1",
    }),
    ready: () => !failed && pub.isReady && sub.isReady,
    close: async () => {
      await Promise.allSettled([
        pub.isOpen ? pub.close() : Promise.resolve(),
        sub.isOpen ? sub.close() : Promise.resolve(),
      ]);
    },
  };
}
