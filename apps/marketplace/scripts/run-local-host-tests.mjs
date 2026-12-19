// Owns a disposable Docker cluster; never consumes an external database URL.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
const rawExec = promisify(execFile),
  exec = (file, args) =>
    rawExec(file, args, {
      timeout: 120000,
      maxBuffer: 2000000,
      windowsHide: true,
    }),
  app = fileURLToPath(new URL("../", import.meta.url));
const nonce = randomBytes(8).toString("hex");
const container = "gigzlk-local-host-" + randomUUID(),
  password = randomBytes(24).toString("hex");
let started = false,
  phase = "cluster startup";
try {
  await exec("docker", [
    "run",
    "--rm",
    "-d",
    "--name",
    container,
    "-e",
    "POSTGRES_PASSWORD=" + password,
    "-e",
    "POSTGRES_DB=gigzlk_bff_local",
    "-p",
    "127.0.0.1::5432",
    "postgres:17-bookworm",
  ]);
  started = true;
  for (let i = 0; i < 60; i++) {
    try {
      await exec("docker", [
        "exec",
        container,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
      ]);
      break;
    } catch {
      if (i === 59) throw Error("Cluster unavailable");
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  const { stdout } = await exec("docker", ["port", container, "5432/tcp"]);
  const port = stdout.trim().split(":").pop();
  phase = "preauth PostgreSQL tests";
  const env = {
    ...process.env,
    NODE_ENV: "development",
    BFF_LOCAL_HOST_ISOLATED_RUN: nonce,
    BFF_LOCAL_HOST_TEST_DATABASE_URL:
      "postgresql://postgres:" +
      password +
      "@127.0.0.1:" +
      port +
      "/gigzlk_bff_local",
  };
  const child = spawn(
    process.execPath,
    [
      "--conditions=react-server",
      "--test",
      "server/auth/local-host.integration.ts",
    ],
    { cwd: app, env, stdio: "inherit", windowsHide: true, timeout: 120000 },
  );
  process.exitCode = await new Promise((done, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => done(code ?? 1));
  });
} catch {
  console.error("Isolated pre-auth verification failed at " + phase);
  process.exitCode = 1;
} finally {
  if (started) await exec("docker", ["rm", "-f", container]);
}
