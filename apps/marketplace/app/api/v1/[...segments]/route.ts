import { serviceBff } from "../../../../server/upstreams/runtime.ts";
import { isDashboardPath } from "../../../../lib/dashboard-records.ts";
import { phase3Bff } from "../../../../server/auth/phase3-composition.ts";
type Context = { params: Promise<{ segments: string[] }> };
export async function GET(request: Request, context: Context) {
  if (isDashboardPath(new URL(request.url).pathname))
    return phase3Bff().dashboard(request);
  return serviceBff(request, (await context.params).segments);
}
export async function POST(request: Request, context: Context) {
  return serviceBff(request, (await context.params).segments);
}
