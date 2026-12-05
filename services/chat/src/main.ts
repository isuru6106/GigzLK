import "reflect-metadata";
import { Controller, Get, Module, Inject, ServiceUnavailableException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Pool } from "pg";

@Controller("health")
class Health {
  constructor(@Inject(Pool) private readonly pool: Pool) {}
  @Get("live") live() {
    return { status: "UP", service: "chat" };
  }
  @Get("ready") async ready() {
    try {
      await this.pool.query("SELECT id FROM chat_conversation LIMIT 0");
    } catch {
      throw new ServiceUnavailableException("Chat database unavailable");
    }
    return { status: "UP", service: "chat" };
  }
}
@Module({
  controllers: [Health],
  providers: [
    {
      provide: Pool,
      useFactory: () => {
        const pool = new Pool({
          connectionString: process.env.DATABASE_URL,
          connectionTimeoutMillis: 2000,
        });
        pool.on("error", () => console.error("Chat database connection unavailable"));
        return pool;
      },
    },
  ],
})
class App {}
async function main() {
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
        req.method === "GET" &&
        ["/health/live", "/health/ready"].includes(req.url)
      )
        next();
      else res.status(403).end();
    },
  );
  app.enableShutdownHooks();
  const host = process.env.HOST ?? "127.0.0.1";
  if (!["127.0.0.1", "0.0.0.0"].includes(host))
    throw new Error("Invalid host");
  await app.listen(port, host);
}
void main().catch(() => {
  console.error("Chat startup failed");
  process.exitCode = 1;
});
