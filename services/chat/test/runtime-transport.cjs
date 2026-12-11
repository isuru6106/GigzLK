const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { Pool } = require("pg");
const { io } = require("socket.io-client");
test(
  "packaged runtime mounts transports but denies untrusted credentials",
  { timeout: 20000 },
  async () => {
    const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
    assert.equal(url.pathname, "/gigzlk_chat");
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    const schema = "runtime_" + randomUUID().replaceAll("-", "");
    const admin = new Pool({ connectionString: url.href });
    let pool, child, socket;
    try {
      await admin.query('CREATE SCHEMA "' + schema + '"');
      pool = new Pool({
        connectionString: url.href,
        options: "-c search_path=" + schema,
      });
      await pool.query(readFileSync("migrations/001_chat.sql", "utf8"));
      const probe = createServer();
      probe.listen(0, "127.0.0.1");
      await once(probe, "listening");
      const port = probe.address().port;
      await new Promise((resolve) => probe.close(resolve));
      url.searchParams.set("options", "-c search_path=" + schema);
      child = spawn(process.execPath, ["dist/main.js"], {
        env: {
          ...process.env,
          DATABASE_URL: url.href,
          PORT: String(port),
          HOST: "127.0.0.1",
          CHAT_REDIS_URL: process.env.CHAT_TEST_REDIS_URL,
          CHAT_SOCKET_ORIGINS: "https://fixture.example.invalid",
        },
        stdio: "ignore",
        windowsHide: true,
      });
      const base = "http://127.0.0.1:" + port;
      let live;
      for (let i = 0; i < 80; i++) {
        try {
          live = await fetch(base + "/health/live");
          if (live.ok) break;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(live?.status, 200);
      assert.equal((await fetch(base + "/health/ready")).status, 200);
      const denied = await fetch(base + "/internal/v1/chat/conversations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer synthetic-untrusted",
        },
        body: JSON.stringify({ assignmentId: randomUUID() }),
      });
      assert.equal(denied.status, 403);
      assert.equal(
        (await pool.query("SELECT count(*) FROM chat_conversation")).rows[0]
          .count,
        "0",
      );
      socket = io(base, {
        transports: ["websocket"],
        reconnection: false,
        timeout: 2000,
        extraHeaders: { Origin: "https://fixture.example.invalid" },
        auth: { proof: "synthetic-untrusted" },
      });
      assert.equal(
        (await once(socket, "connect_error"))[0].message,
        "SOCKET_ACCESS_DENIED",
      );
    } finally {
      socket?.disconnect();
      if (child && child.exitCode === null) {
        const exit = once(child, "exit");
        child.kill();
        await exit;
      }
      if (pool) await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      await admin.end();
    }
  },
);
