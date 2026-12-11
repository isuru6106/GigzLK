import 'server-only';
import { createServiceBff } from '../../../../packages/bff/http.ts';
// Origins alone cannot install custody, signing, MFA or durable mutation ports.
// Reviewed in-process composition can call createServiceBff with real clients.
export const domainAttachmentReady = false;
export const serviceBff = createServiceBff();
