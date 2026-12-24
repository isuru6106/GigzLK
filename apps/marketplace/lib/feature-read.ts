import type { BrowserResult } from "../../../packages/bff/browser.ts";
import type { DomainSummary } from "../../../packages/bff/owner-contracts.ts";
export function readFailure(
  kind: Exclude<BrowserResult<unknown>["kind"], "success">,
): string {
  switch (kind) {
    case "unauthorized":
      return "Sign in required (401). Your session may have expired. Existing recovery restrictions still apply.";
    case "forbidden":
      return "Access denied (403 FORBIDDEN). Signing in again does not grant resource permission.";
    case "invalid":
      return "Invalid request (400 INVALID_REQUEST). Check the resource reference.";
    case "pending":
      return "Original operation recovery pending. Do not replace or resubmit it.";
    default:
      return "Service unavailable (503 AUTH_UNAVAILABLE). No empty or cached success has been substituted. Retry this read when service authority is available.";
  }
}
export function learningSummary(
  value: DomainSummary,
  progress: boolean,
): DomainSummary {
  const states = progress
    ? ["IN_PROGRESS", "SELF_REPORTED_COMPLETE"]
    : ["DRAFT", "PUBLISHED", "ARCHIVED"];
  if (
    !states.includes(value.state) ||
    value.evidence !==
      (progress
        ? "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT"
        : "COURSE_CATALOG_ONLY") ||
    typeof value.count !== 'number' ||
    !Number.isSafeInteger(value.count) ||
    value.count < 0 ||
    value.count > 50 ||
    (!progress && !value.title)
  )
    throw Error("Unavailable projection");
  return value;
}
