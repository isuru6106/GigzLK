import 'server-only';
import { deniedDependencies } from './denied.ts';
import { createAuthHandlers } from './http.ts';
import { phase3Bff } from './phase3-composition.ts';
// Configuring an origin cannot enable authority, custody, transport or cookies.
const denied = createAuthHandlers(deniedDependencies, process.env.MARKETPLACE_BFF_ORIGIN);
export const authHandlers = Object.freeze(Object.fromEntries((['login','logout','session'] as const).map(action => [action, async(request:Request) => {
  try {const runtime=phase3Bff();return runtime.enabled?runtime.auth(request,action):denied[action](request);}catch{return Response.json({code:'AUTH_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
}]))) as ReturnType<typeof createAuthHandlers>;
