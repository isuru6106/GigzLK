import assert from "node:assert/strict";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { request as httpRequest } from "node:http";
const exec = promisify(execFile);
export async function verifyNextStartup(
  url: string,
  epoch: string,
  nonce: string,
) {
  const app = fileURLToPath(new URL("../../", import.meta.url)),
    directory = await mkdtemp(join(tmpdir(), "gigzlk-bff-control-smoke-")),
    config = join(directory, "options.json"),
    marker = join(directory, "loaded");
  await writeFile(config, JSON.stringify({ app, url, epoch, nonce }));
  async function launch(enabled: boolean) {
    const reservation = createServer();
    await new Promise<void>((done) => reservation.listen(0, "127.0.0.1", done));
    const port = (reservation.address() as { port: number }).port;
    await new Promise<void>((done) => reservation.close(() => done()));
    const child = spawn(
      process.execPath,
      [
        resolve(app, "node_modules/next/dist/bin/next"),
        "dev",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      {
        cwd: app,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NODE_ENV: "development",
          NEXT_TELEMETRY_DISABLED: "1",
          BFF_PHASE3_ENABLED: enabled ? "true" : "false",
          BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
          MARKETPLACE_BFF_ORIGIN: "https://localhost:18444",
          BFF_PHASE3_HOST_MODULE: resolve(
            app,
            "server/auth/local-startup-smoke.fixture.cjs",
          ),
          BFF_STARTUP_SMOKE_CONFIG: config,
          CHAT_REDACTION_RELAY_ENABLED: "false",
        },
      },
    );
    let output = "";
    child.stdout!.on("data", (data) => {
      output = (output + String(data)).slice(-16000);
    });
    child.stderr!.on("data", (data) => {
      output = (output + String(data)).slice(-16000);
    });
    const origin = "http://127.0.0.1:" + port;
    try {
      let live = false;
      const deadline = performance.now() + 45000;
      while (performance.now() < deadline) {
        if (child.exitCode !== null)
          throw Error(
            "Owned Next startup exited: " +
              output.replaceAll(url, "[redacted]"),
          );
        try {
          const status = await fetch(origin + "/api/v1/status", {
            signal: AbortSignal.timeout(2000),
          });
          if (
            status.status === 503 &&
            (await status.json()).code === "INTEGRATION_NOT_CONNECTED"
          ) {
            live = true;
            break;
          }
        } catch {
          /* Await the owned server only. */
        }
        await new Promise((done) => setTimeout(done, 250));
      }
      assert.ok(live, output.replaceAll(url, "[redacted]"));
      // Mutating bootstrap is issued ONCE, after a read-only readiness probe.
      const gatewayHeaders = {
        origin: "https://localhost:18444",
        host: "localhost:18444",
        "x-forwarded-proto": "https",
      };
      const response = await throughGateway(
        origin + "/api/v1/client-context",
        gatewayHeaders,
      );
      assert.equal(
        response.status,
        enabled ? 200 : 503,
        output.replaceAll(url, "[redacted]"),
      );
      if (enabled) {
        assert.deepEqual(Object.keys(await response!.json()), ["csrfToken"]);
        const setCookie = response!.headers.get("set-cookie")!;
        assert.match(setCookie, /HttpOnly/);
        assert.match(setCookie, /Secure/);
        assert.match(setCookie, /SameSite=Lax/);
        const cookie = setCookie.split(";")[0];
        const confirmation = await throughGateway(
          origin + "/api/v1/client-context",
          {
            ...gatewayHeaders,
            cookie,
            "x-gigzlk-context-mode": "confirm",
          },
        );
        assert.equal(confirmation.status, 200);
        assert.equal(confirmation.headers.get("set-cookie"), null);
        await access(marker);
      } else {
        assert.equal(response!.headers.get("set-cookie"), null);
        await assert.rejects(access(marker), { code: "ENOENT" });
      }
    } finally {
      await stop(child);
    }
  }
  try {
    await launch(false);
    await launch(true);
  } finally {
    const scope = relative(resolve(tmpdir()), resolve(directory));
    if (
      !scope ||
      isAbsolute(scope) ||
      scope.startsWith("..") ||
      !scope.startsWith("gigzlk-bff-control-smoke-")
    )
      throw Error("Smoke cleanup scope denied");
    await rm(directory, { recursive: true, force: true });
  }
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32")
    await exec("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
    }).catch(() => {});
  else if (child.pid)
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* Already settled. */
    }
  if (child.exitCode === null)
    await new Promise<void>((done) => {
      const timer = setTimeout(done, 5000);
      child.once("exit", () => {
        clearTimeout(timer);
        done();
      });
    });
}
// Native HTTP preserves nginx's explicit Host header; Node fetch overrides it.
function throughGateway(
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { headers, method: "GET" }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 32768) request.destroy(Error("Oversized smoke response"));
        else chunks.push(chunk);
      });
      response.on("error", fail);
      response.on("end", () => {
        clearTimeout(timer);
        const result = new Headers();
        for (const [key, value] of Object.entries(response.headers)) {
          if (Array.isArray(value))
            for (const entry of value) result.append(key, entry);
          else if (value !== undefined) result.set(key, value);
        }
        resolve(
          new Response(Buffer.concat(chunks), {
            status: response.statusCode,
            headers: result,
          }),
        );
      });
    });
    const timer = setTimeout(
      () => request.destroy(Error("Owned gateway request timed out")),
      30000,
    );
    function fail(error: Error) {
      clearTimeout(timer);
      reject(error);
    }
    request.on("error", fail);
    request.end();
  });
}
