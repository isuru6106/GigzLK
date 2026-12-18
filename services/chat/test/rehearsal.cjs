require("reflect-metadata");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { Pool } = require("pg");
const { NestFactory } = require("@nestjs/core");
const { ForbiddenException } = require("@nestjs/common");
const { ChatHttpModule } = require("../dist/chat-http.module.js");

async function main() {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/gigzlk_chat");
  const schema = "chat_demo_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: url.toString() });
  let pool;
  let app;
  let created = false;
  try {
    await admin.query('CREATE SCHEMA "' + schema + '"');
    created = true;
    url.searchParams.set("options", "-c search_path=" + schema);
    pool = new Pool({ connectionString: url.toString() });
    await pool.query(readFileSync("migrations/001_chat.sql", "utf8"));
    await pool.query(readFileSync("migrations/002_read_and_moderation.sql", "utf8"));
    await pool.query(readFileSync("migrations/003_redaction_handoff.sql", "utf8"));
    const assignment = "synthetic-chat-demo-" + randomUUID();
    app = await NestFactory.create(
      ChatHttpModule.withOptions(pool, {
        forRequest(request) {
          const token = request.headers.authorization;
          const account = new Map([
            ["Bearer demo-worker", "demo-worker"],
            ["Bearer demo-publisher", "demo-publisher"],
            ["Bearer demo-outsider", "demo-outsider"],
          ]).get(token);
          return {
            async verify() {
              if (!account)
                throw new ForbiddenException("Synthetic credentials required");
              return {
                serviceId: "synthetic-demo-service",
                accountId: account,
              };
            },
            async requireConversation(principal, assignmentId) {
              if (assignmentId !== assignment)
                throw new ForbiddenException("Synthetic assignment mismatch");
              return {
                assignmentId,
                workerId: "demo-worker",
                publisherId: "demo-publisher",
              };
            },
          };
        },
      }),
      { logger: false },
    );
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    async function request(path, account, body) {
      return fetch(base + "/internal/v1/chat/conversations" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + account,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(5000),
      });
    }
    console.log("LOCAL CHAT REHEARSAL — synthetic assignment and credentials");
    const opened = await request("", "demo-worker", {
      assignmentId: assignment,
    });
    assert.equal(opened.status, 201);
    const { conversationId } = await opened.json();
    console.log("1. Worker opened the assignment conversation");
    const path = "/" + conversationId + "/messages";
    const message = {
      requestId: randomUUID(),
      text: "I have arrived for the assignment.",
    };
    const sent = await request(path, "demo-worker", message);
    assert.equal(sent.status, 201);
    const first = await sent.json();
    assert.equal(first.sender_id, "demo-worker");
    const publisherRead = await request(path, "demo-publisher");
    assert.equal(publisherRead.status, 200);
    assert.equal((await publisherRead.json())[0].body, message.text);
    console.log("2. Worker sent a message; publisher read it");
    const reply = await request(path, "demo-publisher", {
      requestId: randomUUID(),
      text: "Thank you. I will meet you at reception.",
    });
    assert.equal(reply.status, 201);
    const second = await reply.json();
    const polled = await request(
      path + "?after=" + first.sequence,
      "demo-worker",
    );
    assert.equal(polled.status, 200);
    assert.deepEqual(await polled.json(), [second]);
    console.log("3. Publisher replied; worker received the reply by polling");
    const retried = await request(path, "demo-worker", message);
    assert.equal(retried.status, 201);
    assert.deepEqual(await retried.json(), first);
    const all = await request(path, "demo-worker");
    assert.equal((await all.json()).length, 2);
    console.log(
      "4. Retried send recovered the original message without a duplicate",
    );
    assert.equal((await request(path, "demo-outsider")).status, 403);
    assert.equal(
      (
        await request(path, "demo-outsider", {
          requestId: randomUUID(),
          text: "Unauthorized message",
        })
      ).status,
      403,
    );
    console.log("5. Outsider read and send requests were denied");
    console.log("Chat rehearsal passed");
  } finally {
    try {
      if (app) await app.close();
    } finally {
      if (pool) await pool.end();
      try {
        if (created) await admin.query('DROP SCHEMA "' + schema + '" CASCADE');
      } finally {
        await admin.end();
      }
    }
  }
}
main().catch(() => {
  console.error("Chat rehearsal failed");
  process.exitCode = 1;
});
