import { runtimeBoundary } from "./runtime-boundary";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Pool } from "pg";
import { LearningModule } from "./learning.module";
import { DomainErrors } from "./http-boundary";
import { createLearningReadHost, requireLearningReadRole, type LearningReadPorts } from './read-host';
import { learningObservability } from './observability';
export async function bootstrap(readPorts?: LearningReadPorts) {
  runtimeBoundary();
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.pathname !== "/gigzlk_learning"
  )
    throw Error("Dedicated domain database required");
  const port = Number(process.env.PORT ?? "3013");
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid port");
  const pool = new Pool({
    connectionString: url.href,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  try {
    if (readPorts) await requireLearningReadRole(pool);
    const module = LearningModule.withPool(pool, readPorts ? createLearningReadHost(process.env, pool, readPorts) : undefined);
    module.providers!.push({
      provide: "DOMAIN_RUNTIME_POOL",
      useValue: { onApplicationShutdown: () => pool.end() },
    });
    const app = await NestFactory.create<NestExpressApplication>(module, {
      logger: false,
      bodyParser: false,
    });
    app.use(learningObservability(pool));
    app.useBodyParser("json", { limit: "2mb" });
    app.useGlobalFilters(new DomainErrors());
    app.enableShutdownHooks();
    await app.listen(port, process.env.HOST ?? "127.0.0.1");
    return app;
  } catch (error) {
    await pool.end();
    throw error;
  }
}
if (require.main === module)
  void bootstrap().catch(() => {
    console.error("Domain startup unavailable");
    process.exitCode = 1;
  });
