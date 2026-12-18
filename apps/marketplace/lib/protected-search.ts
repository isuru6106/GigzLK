import {
  parseJobQuery,
  type JobListInput,
} from "../../../packages/bff/job-filters.ts";
// This selects the existing authenticated business client, never a new public path.
// Explicit sort selects protected dispatch; metadata population can still deny503.
export function protectedSearch(params: URLSearchParams): JobListInput {
  const query = new URLSearchParams(params);
  if (!query.has('sort')) query.set('sort','id_asc');
  return parseJobQuery(query);
}
