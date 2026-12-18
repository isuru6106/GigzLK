import 'server-only';
import { createMarketplaceDispatch } from './search-dispatch.ts';
import { createAnonymousJobs } from '../jobs/anonymous-jobs.ts';
import { createServiceBff } from '../../../../packages/bff/http.ts';
// Origins alone cannot install custody, signing, MFA or durable mutation ports.
// Reviewed in-process composition can call createServiceBff with real clients.
export const domainAttachmentReady = false;
const privateBff = createServiceBff();
const publicJobs = createAnonymousJobs(process.env.MARKETPLACE_PUBLIC_JOBS_ORIGIN);
export const serviceBff = createMarketplaceDispatch(process.env.MARKETPLACE_PUBLIC_JOBS_ORIGIN ? publicJobs : undefined,privateBff);
