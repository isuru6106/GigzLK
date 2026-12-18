import 'server-only';
import { createAnonymousJobs } from '../jobs/anonymous-jobs.ts';
import { createServiceBff } from '../../../../packages/bff/http.ts';
// Origins alone cannot install custody, signing, MFA or durable mutation ports.
// Reviewed in-process composition can call createServiceBff with real clients.
export const domainAttachmentReady = false;
const privateBff = createServiceBff();
const publicJobs = createAnonymousJobs(process.env.MARKETPLACE_PUBLIC_JOBS_ORIGIN);
export const serviceBff = (request:Request,path:string[]) => request.method==='GET' && path[0]==='jobs' && path.length<=2 && process.env.MARKETPLACE_PUBLIC_JOBS_ORIGIN
  ? publicJobs(request,path) : privateBff(request,path);
