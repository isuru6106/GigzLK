import "server-only";
import { createRequire } from "node:module";
import {
  isAbsolute,
  extname,
  resolve,
  normalize,
  win32,
  posix,
} from "node:path";
import { pathToFileURL } from "node:url";
import { readBffPhase3Config, phase3Origin } from "./phase3-config.ts";
import { installLocalAcceptingBffHost } from "./local-host.ts";
import { createPhase3ProofIssuer } from "./phase3-proof.ts";
import type { LocalHostOptions } from "./local-host-contract.ts";

export type LocalBffStartupOptions = LocalHostOptions &
  Readonly<{ close?(): Promise<void> }>;
export type LocalBffStartupContext = Readonly<{
  origin: typeof phase3Origin;
  role: "local_e2e_bff_runtime";
  schema: "bff_phase3";
  createProofIssuer: typeof createPhase3ProofIssuer;
}>;
export type LocalBffStartupFactory = (
  context: LocalBffStartupContext,
) => Promise<LocalBffStartupOptions> | LocalBffStartupOptions;
type Host = Awaited<ReturnType<typeof installLocalAcceptingBffHost>>;
type StartupPorts = Readonly<{
  load(file: string): Promise<unknown>;
  install(options: LocalHostOptions): Promise<Host>;
}>;
const defaults: StartupPorts = {
  async load(file) {
    return createRequire(pathToFileURL(resolve(process.cwd(), "package.json")))(
      file,
    );
  },
  install: installLocalAcceptingBffHost,
};
function localModulePath(file: string | undefined): file is string {
  if (!file || /[\x00-\x1f\x7f]/.test(file)) return false;
  // Treat both separator spellings as separators even on POSIX. Check raw
  // segments before normalization, which would otherwise erase traversal.
  const safe = (value: string) =>
    !/^[\\/]{2}/.test(value) && !value.split(/[\\/]/).includes("..");
  if (!safe(file) || !isAbsolute(file)) return false;
  if (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(file))
    return false; // No current-drive root, device namespace or drive-relative path.
  if (process.platform === "win32" && file.slice(2).includes(":")) return false; // No alternate data stream.
  return [
    file,
    normalize(file),
    win32.normalize(file),
    posix.normalize(file),
  ].every((value) => safe(value) && [".js", ".cjs"].includes(extname(value)));
}
function configured(value: unknown): value is LocalBffStartupOptions {
  const o = value as LocalBffStartupOptions | undefined;
  return (
    !!o &&
    o.role === "local_e2e_bff_runtime" &&
    o.schema === "bff_phase3" &&
    typeof o.pool?.connect === "function" &&
    typeof o.restore?.assertRestoreCurrent === "function" &&
    typeof o.restore?.read === "function" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(o.restore.epoch) &&
    Buffer.isBuffer(o.custodyKey) &&
    o.custodyKey.length === 32 &&
    !!o.custodyKeyId &&
    Number.isInteger(o.settlementMarginMs) &&
    o.settlementMarginMs >= 1 &&
    o.settlementMarginMs <= 500 &&
    !!o.restoreAudience &&
    !!o.callerIssuer &&
    !!o.serviceAudience &&
    !!o.chatServiceId &&
    typeof o.proofs?.issue === "function" &&
    [o.assertion, o.requireReceiver, o.ingress, o.business].every(
      (f) => typeof f === "function",
    ) &&
    !!o.receivers &&
    [
      "register",
      "verifyEmail",
      "confirmReset",
      "requestReset",
      "login",
      "session",
    ].every((k) => typeof Reflect.get(o.receivers, k) === "function") &&
    !!o.admission &&
    ["namespace", "reserve", "consume", "requirePayload"].every(
      (k) => typeof Reflect.get(o.admission, k) === "function",
    ) &&
    (o.close === undefined || typeof o.close === "function")
  );
}
// Each startup instance latches success OR uncertainty. No automatic retry or
// replacement host after a failed/late installation. Tests inject only these IOs.
export function createLocalBffStartup(
  ports: StartupPorts = defaults,
  environment: () => Readonly<Record<string, string | undefined>> = () =>
    process.env,
) {
  let started: Promise<Host> | undefined, fileAtStart: string | undefined;
  return async () => {
    const env = environment(),
      config = readBffPhase3Config(env);
    if (!config.enabled) return undefined;
    if (
      process.env.NODE_ENV !== "development" ||
      env.NODE_ENV !== "development"
    )
      throw Error("Local BFF development startup required");
    const file = env.BFF_PHASE3_HOST_MODULE;
    if (!localModulePath(file))
      throw Error("Explicit absolute local BFF host module required");
    if (started) {
      if (file !== fileAtStart)
        throw Error("Local BFF host replacement denied");
      return started;
    }
    fileAtStart = file;
    started = (async () => {
      let options: LocalBffStartupOptions | undefined;
      try {
        const loaded = await ports.load(file),
          factory = (
            loaded as { createLocalBffOptions?: LocalBffStartupFactory }
          )?.createLocalBffOptions;
        if (typeof factory !== "function") throw Error("Host factory missing");
        options = await factory(
          Object.freeze({
            origin: phase3Origin,
            role: "local_e2e_bff_runtime",
            schema: "bff_phase3",
            createProofIssuer: createPhase3ProofIssuer,
          }),
        );
        if (!configured(options)) throw Error("Host bindings incomplete");
        // Recheck opt-in after operator IO; never install a late disabled host.
        const current = environment();
        if (
          !readBffPhase3Config(current).enabled ||
          current.NODE_ENV !== "development" ||
          process.env.NODE_ENV !== "development" ||
          current.BFF_PHASE3_HOST_MODULE !== file
        )
          throw Error("Local BFF opt-in changed");
        const host = await ports.install(options);
        if (!host) throw Error("Host unavailable");
        return host;
      } catch {
        if (typeof options?.close === "function")
          try {
            await options.close();
          } catch {
            /* Owned cleanup cannot expose secrets. */
          }
        // Never expose module paths, connection strings, credentials or native errors.
        throw Error("Local BFF startup unavailable");
      }
    })();
    return started;
  };
}
// Next can compile instrumentation and routes separately in the same process.
// Share only the server-owned startup promise; no request identity is global.
const key = Symbol.for("gigzlk.bff.local-startup.v1");
const runtime = globalThis as typeof globalThis & {
  [key]?: ReturnType<typeof createLocalBffStartup>;
};
export async function startLocalBff() {
  return (runtime[key] ??= createLocalBffStartup())();
}
