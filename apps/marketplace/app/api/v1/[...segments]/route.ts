import { serviceBff } from "../../../../server/upstreams/runtime.ts";
import { isDashboardPath } from "../../../../lib/dashboard-records.ts";
import { phase3Bff } from "../../../../server/auth/phase3-composition.ts";
type Context = { params: Promise<{ segments: string[] }> };
export async function GET(request: Request, context: Context) {
  if(new URL(request.url).pathname.startsWith('/api/v1/me/'))return phase3Bff().dashboard(request,'accountViews');
  if (isDashboardPath(new URL(request.url).pathname))
    return phase3Bff().dashboard(request);
  return serviceBff(request, (await context.params).segments);
}
export async function POST(request: Request, context: Context) {
  return serviceBff(request, (await context.params).segments);
}
export async function PUT(request:Request){
  if(new URL(request.url).pathname.startsWith('/api/v1/me/profiles/'))return phase3Bff().dashboard(request,'accountViews');
  return Response.json({code:'INVALID_REQUEST'},{status:400,headers:{'Cache-Control':'no-store'}});
}
