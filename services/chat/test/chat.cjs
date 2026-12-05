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
  } finally {
    if (pool) await pool.end();
    await admin.query('DROP SCHEMA "' + schema + '" CASCADE');
    await admin.end();
  }
});
