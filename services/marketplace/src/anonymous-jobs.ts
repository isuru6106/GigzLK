import {
  BadRequestException,
  Controller,
  DynamicModule,
  Get,
  Header,
  HttpException,
  Inject,
  Module,
  Param,
  Query,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { Pool } from "pg";
const db = Symbol("AnonymousJobsPool");
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const columns =
  'id,title,description,budget_minor AS "budgetMinor",state,revision,published_at AS "publishedAt"';
export function anonymousQuery(query: Record<string, unknown>) {
  if (
    Object.keys(query).some((k) => !["q", "after", "limit"].includes(k)) ||
    (query.q !== undefined &&
      (typeof query.q !== "string" ||
        !query.q.trim() ||
        query.q.length > 120 ||
        query.q.includes("\0") ||
        !query.q.isWellFormed())) ||
    (query.after !== undefined &&
      (typeof query.after !== "string" || !uuid.test(query.after))) ||
    (query.limit !== undefined &&
      (typeof query.limit !== "string" ||
        !/^[1-9][0-9]{0,2}$/.test(query.limit) ||
        Number(query.limit) > 100))
  )
    throw new BadRequestException({ code: "INVALID_REQUEST" });
  return {
    q: query.q as string | undefined,
    after: query.after as string | undefined,
    limit: query.limit === undefined ? 20 : Number(query.limit),
  };
}
@Controller("public/v1/marketplace/jobs")
class AnonymousJobsController {
  constructor(@Inject(db) private readonly pool: Pool) {}
  private async read(sql: string, values: unknown[]) {
    try {
      return (await this.pool.query(sql, values)).rows;
    } catch {
      throw new ServiceUnavailableException({ code: "JOBS_UNAVAILABLE" });
    }
  }
  @Get()
  @Header("Cache-Control", "no-store")
  async list(
    @Query() query: Record<string, unknown>,
    @Req() req: IncomingMessage,
  ) {
    if (req.method !== "GET")
      throw new HttpException({ code: "METHOD_NOT_ALLOWED" }, 405);
    const { q, after, limit } = anonymousQuery(query);
    const pattern =
      q === undefined ? null : "%" + q.trim().replace(/[!%_]/g, "!$&") + "%";
    const rows = await this.read(
      "SELECT " +
        columns +
        " FROM marketplace_job WHERE state='OPEN' AND ($1::uuid IS NULL OR id>$1::uuid) AND ($3::text IS NULL OR title ILIKE $3 ESCAPE '!' OR description ILIKE $3 ESCAPE '!') ORDER BY id LIMIT $2",
      [after ?? null, limit + 1, pattern],
    );
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }
  @Get(":id")
  @Header("Cache-Control", "no-store")
  async detail(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
    @Req() req: IncomingMessage,
  ) {
    if (req.method !== "GET")
      throw new HttpException({ code: "METHOD_NOT_ALLOWED" }, 405);
    if (!uuid.test(id) || Object.keys(query).length)
      throw new BadRequestException({ code: "INVALID_REQUEST" });
    const rows = await this.read(
      "SELECT " +
        columns +
        " FROM marketplace_job WHERE id=$1::uuid AND state='OPEN'",
      [id],
    );
    if (!rows[0]) throw new HttpException({ code: "NOT_FOUND" }, 404);
    return rows[0];
  }
}
@Module({})
export class AnonymousJobsModule {
  static withPool(pool: Pool): DynamicModule {
    return {
      module: AnonymousJobsModule,
      controllers: [AnonymousJobsController],
      providers: [{ provide: db, useValue: pool }],
    };
  }
}
