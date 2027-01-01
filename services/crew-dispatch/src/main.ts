import { createCrewAssignmentTransport, type CrewAssignmentTransportBinding } from './assignment-transport';
import { verifyAssignmentBody } from './assignment-contract';
import { runtimeBoundary } from "./runtime-boundary";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Pool } from "pg";
import { CrewModule } from "./crew.module";
import { DomainErrors } from "./http-boundary";
export async function bootstrap(transportBinding?: CrewAssignmentTransportBinding) {
  runtimeBoundary();
  const transport = createCrewAssignmentTransport(process.env, transportBinding?.settings, transportBinding?.ports);
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.pathname !== "/gigzlk_crew"
  )
    throw Error("Dedicated domain database required");
  const port = Number(process.env.PORT ?? "3014");
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid port");
  const pool = new Pool({
    connectionString: url.href,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  const module = CrewModule.withPool(pool, undefined, transport);
  module.providers!.push({
    provide: "DOMAIN_RUNTIME_POOL",
    useValue: { onApplicationShutdown: () => pool.end() },
  });
  try {
    const app = await NestFactory.create<NestExpressApplication>(module, {
      logger: false,
      bodyParser: false,
    });
    app.useBodyParser("json", { limit: "2mb", verify: verifyAssignmentBody });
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
