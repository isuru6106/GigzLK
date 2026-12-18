import "server-only";
import {
  project,
  requestSpec,
  strictJson,
  uuid,
  WireError,
} from "../../../../packages/bff/service-contracts.ts";
const json = (status: number, body: unknown) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export function createAnonymousJobs(origin?: string) {
  let upstream: string | undefined;
  if (origin) {
    const u = new URL(origin);
    if (
      u.origin !== origin ||
      u.username ||
      u.password ||
      (u.protocol !== "https:" &&
        !(
          u.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
        ))
    )
      throw Error("Invalid public jobs origin");
    upstream = u.origin;
  }
  return async (request: Request, path: string[]): Promise<Response> => {
    if (request.method !== "GET")
      return json(405, { code: "METHOD_NOT_ALLOWED" });
    if (!upstream || process.env.NODE_ENV === "production")
      return json(503, { code: "JOBS_UNAVAILABLE" });
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 5000);
    const abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    try {
      if (request.signal.aborted) controller.abort();
      const query = new URL(request.url).searchParams;
      if (path[0] !== "jobs" || path.length > 2 || path.length < 1)
        throw new WireError(404);
      for (const key of query.keys())
        if (
          !["q", "after", "limit"].includes(key) ||
          query.getAll(key).length !== 1
        )
          throw new WireError(400);
      if (path.length === 2 && (!uuid(path[1]) || query.size))
        throw new WireError(400);
      if (query.has("after") && !uuid(query.get("after")))
        throw new WireError(400);
      if (
        query.has("limit") &&
        !/^(?:[1-9]|[1-9][0-9]|100)$/.test(query.get("limit")!)
      )
        throw new WireError(400);
      const input =
        path.length === 2
          ? { id: path[1] }
          : {
              ...(query.has("q") ? { q: query.get("q")! } : {}),
              ...(query.has("after") ? { after: query.get("after")! } : {}),
              ...(query.has("limit")
                ? { limit: Number(query.get("limit")) }
                : {}),
            };
      const op = path.length === 2 ? "jobs.read" : "jobs.list";
      try {
        requestSpec(op, input);
      } catch {
        throw new WireError(400);
      }
      const target =
        upstream +
        "/public/v1/marketplace/jobs" +
        (path.length === 2
          ? "/" + path[1]
          : query.size
            ? "?" + query.toString()
            : "");
      const response = await fetch(target, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
        cache: "no-store",
        credentials: "omit",
        headers: { Accept: "application/json" },
      });
      if (!response.ok)
        throw new WireError(
          response.status === 404 ? 404 : response.status === 400 ? 400 : 503,
        );
      if (
        !/^application\/json(?:;|$)/i.test(
          response.headers.get("content-type") ?? "",
        )
      )
        throw new WireError();
      const reader = response.body?.getReader();
      if (!reader) throw new WireError();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const r = await reader.read();
          if (r.done) break;
          size += r.value.length;
          if (size > 1048576) {
            void reader.cancel().catch(() => {});
            throw new WireError();
          }
          chunks.push(r.value);
        }
      } finally {
        reader.releaseLock();
      }
      controller.signal.throwIfAborted();
      const value = project(
        op,
        strictJson(
          new TextDecoder("utf-8", { fatal: true }).decode(
            Buffer.concat(chunks),
          ),
        ),
        input,
      );
      const jobs = "items" in value ? value.items : [value];
      if (jobs.some((job) => job.state !== "OPEN")) throw new WireError();
      return json(200, value);
    } catch (e) {
      const status = e instanceof WireError ? e.status : 503;
      return json(status, {
        code:
          status === 400
            ? "INVALID_REQUEST"
            : status === 404
              ? "NOT_FOUND"
              : "JOBS_UNAVAILABLE",
      });
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", abort);
      controller.abort();
    }
  };
}
