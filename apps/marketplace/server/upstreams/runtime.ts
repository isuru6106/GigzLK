import 'server-only';
import { createMarketplaceDispatch } from './search-dispatch.ts';
import { createAnonymousJobs } from '../jobs/anonymous-jobs.ts';
import { createServiceBff } from '../../../../packages/bff/http.ts';
import {phase3Bff} from '../auth/phase3-composition.ts';
// Origins alone cannot install custody, signing, MFA or durable mutation ports.
// Reviewed in-process composition can call createServiceBff with real clients.
export const domainAttachmentReady = false;
const deniedBff = createServiceBff();
const privateBff = async(request:Request,path:string[]) => {
  try {const graph=phase3Bff();return graph.enabled?createServiceBff(await graph.business())(request,path):deniedBff(request,path);}
  catch{return Response.json({code:'AUTH_UNAVAILABLE',recovery:'PENDING'},{status:503,headers:{'Cache-Control':'no-store'}});}
};
const publicJobs = createAnonymousJobs(process.env.MARKETPLACE_PUBLIC_JOBS_ORIGIN);
export const serviceBff = createMarketplaceDispatch(process.env.MARKETPLACE_PUBLIC_JOBS_ORIGIN ? publicJobs : undefined,privateBff);
