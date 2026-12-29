import { strictJson, uuid } from "../../../packages/bff/service-contracts.ts";
export class DashboardError extends Error {
  constructor(readonlyStatus = 503) {
    super("Dashboard read unavailable");
    this.status = readonlyStatus;
  }
  readonly status: number;
}
export type RecordKind =
  | "publisher.jobs"
  | "applications.me"
  | "applications.job"
  | "applications.read"
  | "offers.list"
  | "offers.read";
export type Selection = Readonly<{
  kind: RecordKind;
  id?: string;
  after?: string;
  limit: number;
  list: boolean;
}>;
export type ApplicationRecord = Readonly<{
  id: string;
  jobId: string;
  jobRevision: number;
  revision: number;
  state: "SUBMITTED" | "SHORTLISTED" | "REJECTED" | "WITHDRAWN" | "ACCEPTED";
  submittedAt: string;
}>;
export type OfferRecord = Readonly<{
  id: string;
  jobId: string;
  applicationId: string;
  jobRevision: number;
  applicationRevision: number;
  revision: number;
  state: "PENDING" | "ACCEPTED" | "DECLINED";
  grossMinor: string;
  currency: "LKR";
  expiresAt: string;
  acceptedAt: string | null;
  expired: boolean;
}>;
export type JobRecord = Readonly<{
  id: string;
  title: string;
  description: string;
  budgetMinor: number;
  state: "OPEN" | "CLOSED";
  revision: number;
  publishedAt: string;
}>;
export type DashboardRecord = JobRecord | ApplicationRecord | OfferRecord;
export type RecordPage = Readonly<{
  items: DashboardRecord[];
  nextCursor: string | null;
}>;
export type Association = Readonly<{
  id: string;
  jobId?: string;
  publisherId?: string;
  applicantId?: string;
  workerId?: string;
  applicationId?: string;
}>;
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new DashboardError();
  return v as Record<string, unknown>;
};
const id = (v: unknown) => {
  if (!uuid(v)) throw new DashboardError();
  return v;
};
const number = (v: unknown) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2147483647)
    throw new DashboardError();
  return v;
};
const text = (v: unknown, max: number) => {
  if (
    typeof v !== "string" ||
    !v.trim() ||
    v.length > max ||
    !v.isWellFormed() ||
    v.includes("\0")
  )
    throw new DashboardError();
  return v;
};
const instant = (v: unknown) => {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString() !== v
  )
    throw new DashboardError();
  return v;
};
export function isDashboardPath(path: string) {
  return /^\/api\/v1\/(publisher\/jobs|applications(?:\/.*)?|offers(?:\/.*)?|jobs\/[^/]+\/applications)$/.test(
    path,
  );
}
export function dashboardSelection(url: URL): Selection {
  let kind: RecordKind, idValue: string | undefined;
  const p = url.pathname;
  if (p === "/api/v1/publisher/jobs") kind = "publisher.jobs";
  else if (p === "/api/v1/applications/me") kind = "applications.me";
  else if (p === "/api/v1/offers") kind = "offers.list";
  else if (/^\/api\/v1\/jobs\/[^/]+\/applications$/.test(p)) {
    kind = "applications.job";
    idValue = p.split("/")[4];
  } else if (/^\/api\/v1\/applications\/[^/]+$/.test(p)) {
    kind = "applications.read";
    idValue = p.split("/")[4];
  } else if (/^\/api\/v1\/offers\/[^/]+$/.test(p)) {
    kind = "offers.read";
    idValue = p.split("/")[4];
  } else throw new DashboardError(400);
  const list = !kind.endsWith(".read");
  if (idValue !== undefined && !uuid(idValue)) throw new DashboardError(400);
  for (const key of url.searchParams.keys())
    if (
      !list ||
      !["after", "limit"].includes(key) ||
      url.searchParams.getAll(key).length !== 1
    )
      throw new DashboardError(400);
  const after = url.searchParams.get("after") ?? undefined,
    raw = url.searchParams.get("limit") ?? "20";
  if (
    (after !== undefined && !uuid(after)) ||
    !/^[1-9][0-9]{0,2}$/.test(raw) ||
    Number(raw) > 100
  )
    throw new DashboardError(400);
  return Object.freeze({
    kind,
    ...(idValue ? { id: idValue } : {}),
    ...(after ? { after } : {}),
    limit: Number(raw),
    list,
  });
}
export function dashboardPath(s: Selection) {
  const path =
    s.kind === "publisher.jobs"
      ? "/publisher/jobs"
      : s.kind === "applications.me"
        ? "/applications/me"
        : s.kind === "applications.job"
          ? `/jobs/${s.id}/applications`
          : s.kind === "applications.read"
            ? `/applications/${s.id}`
            : s.kind === "offers.list"
              ? "/offers"
              : `/offers/${s.id}`;
  return (
    path +
    (s.list
      ? "?" +
        new URLSearchParams({
          ...(s.after ? { after: s.after } : {}),
          limit: String(s.limit),
        })
      : "")
  );
}
function record(
  s: Selection,
  value: unknown,
  native: boolean,
): DashboardRecord {
  const v = obj(value);
  let result: DashboardRecord;
  if (s.kind === "publisher.jobs") {
    if (!["OPEN", "CLOSED"].includes(String(v.state)))
      throw new DashboardError();
    result = {
      id: id(v.id),
      title: text(v.title, 120),
      description: text(v.description, 4000),
      budgetMinor: number(v.budgetMinor),
      state: v.state as JobRecord["state"],
      revision: number(v.revision),
      publishedAt: instant(v.publishedAt),
    };
  } else if (s.kind.startsWith("applications.")) {
    if (
      ![
        "SUBMITTED",
        "SHORTLISTED",
        "REJECTED",
        "WITHDRAWN",
        "ACCEPTED",
      ].includes(String(v.state))
    )
      throw new DashboardError();
    result = {
      id: id(v.id),
      jobId: id(v.jobId),
      jobRevision: number(v.jobRevision),
      revision: number(v.revision),
      state: v.state as ApplicationRecord["state"],
      submittedAt: instant(v.submittedAt),
    };
    if (s.kind === "applications.job" && result.jobId !== s.id)
      throw new DashboardError();
  } else {
    if (
      !["PENDING", "ACCEPTED", "DECLINED"].includes(String(v.state)) ||
      typeof v.grossMinor !== "string" ||
      !/^[1-9][0-9]{0,9}$/.test(v.grossMinor) ||
      BigInt(v.grossMinor) > BigInt(2147483647) ||
      v.currency !== "LKR" ||
      typeof v.expired !== "boolean" ||
      (v.state === "ACCEPTED") !== (v.acceptedAt !== null) ||
      (v.state !== "PENDING" && v.expired)
    )
      throw new DashboardError();
    result = {
      id: id(v.id),
      jobId: id(v.jobId),
      applicationId: id(v.applicationId),
      jobRevision: number(v.jobRevision),
      applicationRevision: number(v.applicationRevision),
      revision: number(v.revision),
      state: v.state as OfferRecord["state"],
      grossMinor: v.grossMinor,
      currency: "LKR",
      expiresAt: instant(v.expiresAt),
      acceptedAt: v.acceptedAt === null ? null : instant(v.acceptedAt),
      expired: v.expired,
    };
  }
  if (!s.list && result.id !== s.id) throw new DashboardError();
  if (
    !native &&
    (Object.keys(v).length !== Object.keys(result).length ||
      Object.keys(v).some((k) => !Object.hasOwn(result, k)))
  )
    throw new DashboardError();
  return Object.freeze(result);
}
export function dashboardProject(
  s: Selection,
  value: unknown,
  native = false,
): RecordPage | DashboardRecord {
  if (!s.list) return record(s, value, native);
  const v = obj(value);
  if (
    Object.keys(v).sort().join() !== "items,nextCursor" ||
    !Array.isArray(v.items) ||
    v.items.length > s.limit
  )
    throw new DashboardError();
  const items = v.items.map((row) => record(s, row, native));
  let previous = s.after ?? "";
  for (const row of items) {
    if (row.id <= previous) throw new DashboardError();
    previous = row.id;
  }
  if (
    v.nextCursor !== null &&
    (id(v.nextCursor) !== items.at(-1)?.id || items.length !== s.limit)
  )
    throw new DashboardError();
  return Object.freeze({ items, nextCursor: v.nextCursor as string | null });
}
export function nativeAssociations(
  s: Selection,
  value: unknown,
  accountId: string,
): readonly Association[] {
  const rows = s.list ? obj(value).items : [value];
  if (!Array.isArray(rows) || rows.length > s.limit) throw new DashboardError();
  return Object.freeze(
    rows.map((raw) => {
      const v = obj(raw),
        base = { id: id(v.id) };
      if (s.kind === "publisher.jobs") {
        if (v.publisherId !== accountId) throw new DashboardError();
        return Object.freeze({ ...base, publisherId: id(v.publisherId) });
      }
      if (s.kind.startsWith("applications.")) {
        const applicantId = id(v.applicantId),
          jobId = id(v.jobId);
        if (
          (s.kind === "applications.me" && applicantId !== accountId) ||
          (s.kind === "applications.job" && jobId !== s.id)
        )
          throw new DashboardError();
        return Object.freeze({ ...base, jobId, applicantId });
      }
      const publisherId = id(v.publisherId),
        workerId = id(v.workerId);
      if (publisherId !== accountId && workerId !== accountId)
        throw new DashboardError();
      return Object.freeze({
        ...base,
        jobId: id(v.jobId),
        applicationId: id(v.applicationId),
        publisherId,
        workerId,
      });
    }),
  );
}
export type DashboardResult =
  | Readonly<{ kind: "success"; value: RecordPage | DashboardRecord }>
  | Readonly<{
      kind: "unauthorized" | "concealed" | "invalid" | "unavailable";
    }>;
export async function readDashboard(
  s: Selection,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<DashboardResult> {
  const controller = new AbortController(),
    combined = AbortSignal.any([signal, controller.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const response = await fetcher("/api/v1" + dashboardPath(s), {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: combined,
          headers: { accept: "application/json" },
        });
        const value = await dashboardJson(response, combined);
        combined.throwIfAborted();
        if (response.status === 200)
          return {
            kind: "success",
            value: dashboardProject(s, value),
          } as const;
        const code = obj(value).code,
          keys = Object.keys(obj(value)).sort().join();
        if (
          keys === "code" &&
          response.status === 401 &&
          code === "SESSION_INVALID"
        )
          return { kind: "unauthorized" } as const;
        if (
          keys === "code" &&
          ((response.status === 403 && code === "FORBIDDEN") ||
            (response.status === 404 && code === "NOT_FOUND"))
        )
          return { kind: "concealed" } as const;
        if (
          keys === "code" &&
          response.status === 400 &&
          code === "INVALID_REQUEST"
        )
          return { kind: "invalid" } as const;
        return { kind: "unavailable" } as const;
      })(),
      new Promise<DashboardResult>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ kind: "unavailable" });
        }, 5000);
      }),
    ]);
  } catch {
    return { kind: "unavailable" };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
export async function dashboardJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  if (
    response.redirected ||
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get("content-type") ?? "",
    ) ||
    !(response.headers.get("cache-control") ?? "")
      .split(",")
      .some((v) => v.trim().toLowerCase() === "no-store") ||
    !response.body
  ) {
    try {
      await response.body?.cancel();
    } catch {}
    throw new DashboardError();
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let source = "",
    bytes = 0;
  const stop = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 131072) throw new DashboardError();
      source += decoder.decode(next.value, { stream: true });
    }
    source += decoder.decode();
    signal.throwIfAborted();
    return strictJson(source);
  } finally {
    signal.removeEventListener("abort", stop);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
