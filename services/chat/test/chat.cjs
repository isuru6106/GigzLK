const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { ChatService, UnavailableChatAuthority } = require("../dist/chat.js");
test("Chat PostgreSQL foundation", async () => {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/gigzlk_chat");
  const schema = "chat_test_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: url.toString() });
  let pool;
  try {
    await admin.query('CREATE SCHEMA "' + schema + '"');
    url.searchParams.set("options", "-c search_path=" + schema);
    pool = new Pool({ connectionString: url.toString() });
    await pool.query(readFileSync("migrations/001_chat.sql", "utf8"));
    await pool.query(readFileSync("migrations/002_read_and_moderation.sql", "utf8"));
    await pool.query(readFileSync("migrations/003_redaction_handoff.sql", "utf8"));
    let account = "worker";
    let permitted = true;
    const authority = {
      async verify() {
        return { serviceId: "synthetic-service", accountId: account };
      },
      async requireConversation(p, assignmentId) {
        if (!permitted) throw new Error("Synthetic revocation");
        return { assignmentId, workerId: "worker", publisherId: "publisher" };
      },
    };
    const chat = new ChatService(pool, authority);
    const id = await chat.open("synthetic-assignment");
    assert.equal(await chat.open("synthetic-assignment"), id);
    const key = randomUUID();
    const [first, retry] = await Promise.all([
      chat.send(id, key, "Hello"),
      chat.send(id, key, "Hello"),
    ]);
    assert.deepEqual(first, retry);
    await assert.rejects(chat.send(id, key, "Changed"));
    account = "publisher";
    const reply = await chat.send(id, randomUUID(), "Reply");
    assert.deepEqual(
      (await chat.history(id)).map((x) => x.body),
      ["Hello", "Reply"],
    );
    assert.deepEqual(
      (await chat.history(id, first.sequence)).map((x) => x.sequence),
      [reply.sequence],
    );
    account = "outsider";
    await assert.rejects(chat.send(id, randomUUID(), "Denied"));
    await assert.rejects(chat.history(id));
    account = "worker";
    permitted = false;
    await assert.rejects(chat.history(id));
    permitted = true;
    const denied = new ChatService(pool, new UnavailableChatAuthority());
    await assert.rejects(denied.open("assignment"));
    await assert.rejects(chat.send(id, randomUUID(), " "));
    await assert.rejects(chat.history(id, "-1"));
    for (let i = 0; i < 51; i++)
      await chat.send(id, randomUUID(), "message " + i);
    const page = await chat.history(id);
    assert.equal(page.length, 50);
    const next = await chat.history(id, page.at(-1).sequence);
    assert.equal(next.length, 3);
    assert.equal(new Set([...page, ...next].map((x) => x.sequence)).size, 53);
    require("reflect-metadata");
    const { NestFactory } = require("@nestjs/core");
    const { ForbiddenException } = require("@nestjs/common");
    const { ChatHttpModule } = require("../dist/chat-http.module.js");
    let revoked = false;
    const app = await NestFactory.create(
      ChatHttpModule.withOptions(pool, {
        forRequest(request) {
          const token = request.headers.authorization;
          const who =
            token === "Bearer worker"
              ? "worker"
              : token === "Bearer publisher"
                ? "publisher"
                : "outsider";
          return {
            async verify() {
              if (revoked || !token)
                throw new ForbiddenException("Synthetic denial");
              return { serviceId: "synthetic-service", accountId: who };
            },
            async requireConversation(p, assignmentId) {
              return {
                assignmentId,
                workerId: "worker",
                publisherId: "publisher",
              };
            },
          };
        },
      }),
      { logger: false },
    );
    try {
      await app.listen(0, "127.0.0.1");
      const base = await app.getUrl();
      const call = (path, who, body) =>
        fetch(base + "/internal/v1/chat/conversations" + path, {
          method: body ? "POST" : "GET",
          headers: {
            ...(who ? { Authorization: "Bearer " + who } : {}),
            "Content-Type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const opened = await call("", "worker", {
        assignmentId: "http-assignment",
      });
      assert.equal(opened.status, 201);
      assert.equal(opened.headers.get("cache-control"), "no-store");
      const conversation = (await opened.json()).conversationId;
      const path = "/" + conversation + "/messages";
      const requestId = randomUUID();
      const sent = await call(path, "worker", {
        requestId,
        text: "HTTP hello",
      });
      assert.equal(sent.status, 201);
      const message = await sent.json();
      assert.equal(message.sender_id, "worker");
      const repeated = await call(path, "worker", {
        requestId,
        text: "HTTP hello",
      });
      assert.deepEqual(await repeated.json(), message);
      assert.equal(
        (await call(path, "worker", { requestId, text: "different" })).status,
        409,
      );
      await call(path, "publisher", {
        requestId: randomUUID(),
        text: "HTTP reply",
      });
      const history = await call(path, "publisher");
      assert.deepEqual(
        (await history.json()).map((x) => x.body),
        ["HTTP hello", "HTTP reply"],
      );
      const polled = await call(path + "?after=" + message.sequence, "worker");
      assert.deepEqual(
        (await polled.json()).map((x) => x.body),
        ["HTTP reply"],
      );
      assert.equal((await call(path, "outsider")).status, 403);
      assert.equal((await call(path, null)).status, 403);
      assert.equal(
        (
          await call(path, "worker", {
            requestId: randomUUID(),
            text: "bad",
            senderId: "publisher",
          })
        ).status,
        400,
      );
      assert.equal((await call(path + "?after=-1", "worker")).status, 400);
      revoked = true;
      assert.equal((await call(path, "worker")).status, 403);
    } finally {
      await app.close();
    }
  } finally {
    if (pool) await pool.end();
    await admin.query('DROP SCHEMA "' + schema + '" CASCADE');
    await admin.end();
  }
});
