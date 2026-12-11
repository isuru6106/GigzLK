import { serviceBff } from '../../../../server/upstreams/runtime';
type Context = { params: Promise<{ segments: string[] }> };
export async function GET(request: Request, context: Context) { return serviceBff(request, (await context.params).segments); }
export async function POST(request: Request, context: Context) { return serviceBff(request, (await context.params).segments); }
