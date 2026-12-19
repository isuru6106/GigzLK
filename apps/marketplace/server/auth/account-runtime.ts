import "server-only";
import { createBrowserAccountHandler } from "./account-http.ts";
import { phase3Bff } from './phase3-composition.ts';
// A configured origin never installs CSRF, delivery, reset or durable authority.
const denied = createBrowserAccountHandler(
  process.env.MARKETPLACE_BFF_ORIGIN,
);
export const accountHandler: ReturnType<typeof createBrowserAccountHandler> = async(request,action) => {
  try {const runtime=phase3Bff();return runtime.enabled?runtime.account(request,action):denied(request,action);}catch{return Response.json({code:'AUTH_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
};
