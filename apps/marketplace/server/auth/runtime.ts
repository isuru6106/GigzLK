import 'server-only';
import { deniedDependencies } from './denied.ts';
import { createAuthHandlers } from './http.ts';
// Configuring an origin cannot enable authority, custody, transport or cookies.
export const authHandlers = createAuthHandlers(deniedDependencies, process.env.MARKETPLACE_BFF_ORIGIN);
