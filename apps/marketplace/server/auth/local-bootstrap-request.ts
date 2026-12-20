import "server-only";
import { phase3Origin, readBffPhase3Config } from "./phase3-config.ts";
// Next retains its private listen address in Request.url behind the local nginx
// hop. Reconstruct only this GET, under explicit dev opt-in and exact gateway
// headers. These headers never establish user, service or payload authority.
export function localBootstrapRequest(request: Request): Request {
  const url = new URL(request.url);
  if (url.origin === phase3Origin) return request;
  if (
    process.env.NODE_ENV !== "development" ||
    !readBffPhase3Config().enabled ||
    request.method !== "GET" ||
    request.body ||
    url.pathname !== "/api/v1/client-context" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    request.headers.get("host") !== "localhost:18444" ||
    request.headers.get("x-forwarded-proto") !== "https" ||
    ![null, "localhost:18444"].includes(
      request.headers.get("x-forwarded-host"),
    ) ||
    (request.headers.get("origin") !== null &&
      request.headers.get("origin") !== phase3Origin) ||
    ![null, "same-origin"].includes(request.headers.get("sec-fetch-site"))
  )
    return request;
  return new Request(phase3Origin + url.pathname + url.search, {
    method: "GET",
    headers: request.headers,
    signal: request.signal,
  });
}
