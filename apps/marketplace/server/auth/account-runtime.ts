import "server-only";
import { createBrowserAccountHandler } from "./account-http.ts";
// A configured origin never installs CSRF, delivery, reset or durable authority.
export const accountHandler = createBrowserAccountHandler(
  process.env.MARKETPLACE_BFF_ORIGIN,
);
