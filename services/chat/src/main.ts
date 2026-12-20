import { attachLocalChatStartup } from "./local-startup";
import { runtimeBoundary } from "./runtime-boundary";
import "reflect-metadata";
import {
  Controller,
  Get,
  Module,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Pool } from "pg";
import { ChatHttpModule, type ChatRequestAuthority } from "./chat-http.module";
import { UnavailableChatAuthority } from "./chat";
import { connectSocketRedis } from "./socket-gateway";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 2000,
});
pool.on("error", () => console.error("Chat database connection unavailable"));
let realtimeReady = () => false;
let stopRealtime = () => Promise.resolve();
let httpAuthority: ChatRequestAuthority = {
  forRequest: () => new UnavailableChatAuthority(),
};

@Controller("health")
class Health {
  constructor(@Inject(Pool) private readonly pool: Pool) {}
  @Get("live") live() {
    return { status: "UP", service: "chat" };
  }
  @Get("ready") async ready() {
    try {
      await this.pool.query("SELECT id FROM chat_conversation LIMIT 0");
      await this.pool.query(
        "SELECT 1 FROM chat_read_receipt,chat_message_deletion,chat_redaction_handoff LIMIT 0",
      );
      if (process.env.CHAT_REDIS_URL && !realtimeReady())
        throw Error("Redis unavailable");
    } catch {
      throw new ServiceUnavailableException("Chat database unavailable");
    }
    return { status: "UP", service: "chat" };
  }
}
@Module({
  imports: [
    ChatHttpModule.withOptions(pool, {
      forRequest: (request) => httpAuthority.forRequest(request),
    }),
  ],
  controllers: [Health],
  providers: [
    {
      provide: "TransportLifecycle",
      useValue: {
        async onApplicationShutdown() {
          await stopRealtime();
          await pool.end();
        },
      },
    },
    {
      provide: Pool,
      useValue: pool,
    },
  ],
})
class App {}
async function main() {
  runtimeBoundary();
  // Absent or invalid opt-in host bindings retain denying authorities.
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");
  const port = Number(process.env.PORT ?? 3012);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid port");
  const app = await NestFactory.create(App);
  app.use(
    (
      req: { method: string; url: string },
      res: { status: (code: number) => { end: () => void } },
      next: () => void,
    ) => {
      if (
        (req.method === "GET" &&
          ["/health/live", "/health/ready"].includes(req.url)) ||
        (/^(?:GET|POST)$/.test(req.method) &&
          /^\/internal\/v1\/chat\/conversations(?:\/|\?|$)/.test(req.url))
      )
        next();
      else res.status(403).end();
    },
  );
  const origins = (process.env.CHAT_SOCKET_ORIGINS ?? "")
    .split(",")
    .filter(Boolean);
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      parsed.origin !== origin
    )
      throw Error("Invalid Socket origin");
  }
  const redis = process.env.CHAT_REDIS_URL
    ? await connectSocketRedis(process.env.CHAT_REDIS_URL)
    : undefined;
  realtimeReady = () => redis?.ready() ?? false;
  const attachment = await attachLocalChatStartup(
    app.getHttpServer(),
    pool,
    process.env,
    realtimeReady,
  );
  const gateway = attachment.gateway;
  httpAuthority = attachment.httpAuthority;
  if (redis) gateway.io.adapter(redis.adapter);
  stopRealtime = async () => {
    await gateway.close();
    await redis?.close();
    await attachment.closeAuthority();
  };
  app.enableShutdownHooks();
  const host = process.env.HOST ?? "127.0.0.1";
  if (!["127.0.0.1", "0.0.0.0"].includes(host)) throw new Error("Invalid host");
  await app.listen(port, host);
  // Disposable process tests synchronize on actual listening, not cold-import timing.
  // No HTTP authority or production activation is supplied by this test-only signal.
  if (process.env.NODE_ENV === "test" && process.send && process.connected)
    process.send({ type: "CHAT_LISTENING" }, () => {});
}
void main().catch(async () => {
  await stopRealtime().catch(() => {});
  await pool.end().catch(() => {});
  console.error("Chat startup failed");
  process.exitCode = 1;
});
