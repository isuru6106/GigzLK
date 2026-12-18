// Only guide §3's browser discovery keys. No native-only budget/category filters.
export type DiscoveryQuery = { q?: string; after?: string; limit: number };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export function parseDiscovery(params: URLSearchParams): DiscoveryQuery {
  if (["category", "location", "shiftType"].some((key) => params.has(key)))
    throw Error(
      "Category, location and shift filters are not supported yet. No search was sent.",
    );
  if (["minPay", "maxPay", "sort"].some((key) => params.has(key)))
    throw Error(
      "Pay and sort filters require protected search in the service workspace. No anonymous search was sent.",
    );
  for (const key of params.keys())
    if (
      !["q", "after", "limit"].includes(key) ||
      params.getAll(key).length !== 1
    )
      throw Error("Unsupported or duplicate search parameter");
  const q = (params.get("q") ?? "").trim(),
    after = params.get("after") ?? undefined;
  const raw = params.get("limit") ?? "20";
  if (
    q.length > 120 ||
    !q.isWellFormed() ||
    q.includes("\0") ||
    (params.has("after") && !uuid.test(after!)) ||
    !/^[1-9][0-9]{0,2}$/.test(raw) ||
    Number(raw) > 100
  )
    throw Error("Invalid search");
  return {
    ...(q ? { q } : {}),
    ...(after ? { after } : {}),
    limit: Number(raw),
  };
}
export function discoveryUrl(input: DiscoveryQuery) {
  const p = new URLSearchParams();
  if (input.q) p.set("q", input.q);
  if (input.after) p.set("after", input.after);
  p.set("limit", String(input.limit));
  parseDiscovery(p);
  return "/jobs?" + p;
}
export function formatLkrMinor(value: string | number): string {
  const raw =
    typeof value === "number"
      ? Number.isSafeInteger(value) && value >= 0
        ? String(value)
        : ""
      : value;
  if (!/^(0|[1-9][0-9]{0,29})$/.test(raw)) throw Error("Invalid minor units");
  const digits = raw.padStart(3, "0"),
    whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `LKR ${whole}.${digits.slice(-2)}`;
}
export function safeReturn(value: string | null): string {
  if (
    !value ||
    !/^\/(jobs(?:\/[0-9a-f-]{36})?|worker|publisher|services)$/.test(value)
  )
    return "/jobs";
  return value;
}
