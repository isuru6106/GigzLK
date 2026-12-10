import { cancelListing } from '../../../../../../server/jobs/runtime.ts';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ jobId: string }> };
export const POST = async (request: Request, context: Context) => cancelListing(request, (await context.params).jobId);
