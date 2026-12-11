import 'server-only';
import { createServiceBff } from '../../../../packages/bff/http.ts';
// Separate ADMIN audience/MFA custody required; never reuse marketplace access.
export const domainAttachmentReady = false;
export const serviceBff = createServiceBff();
