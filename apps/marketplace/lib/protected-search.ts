import {
  parseJobQuery,
  type JobListInput,
} from "../../../packages/bff/job-filters.ts";
// This selects the existing authenticated business client, never a new public path.
// The optional anonymous server composition cannot accept these selectors.
export function protectedSearch(params: URLSearchParams): JobListInput {
  if (["category", "location", "shiftType"].some((key) => params.has(key)))
    throw Error(
      "Category, location and shift filters are not supported yet. No search was sent.",
    );
  return parseJobQuery(params);
}
