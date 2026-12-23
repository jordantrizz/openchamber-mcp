import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { loadConfig } from "../src/config.js";
import { createOpenCodeClient, OpenCodeError } from "../src/opencode/client.js";
import type { OpenCodeClient } from "../src/opencode/client.js";
import { OpenCodeV2Client } from "../src/opencode/v2.js";
import { startFakeOpenCode, type FakeOpenCode } from "./helpers/fake-opencode.js";

const SECRET = "pw-secret-value-xyz";

let fake: FakeOpenCode;
let client: OpenCodeClient;

function testConfig(url: string, extra: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    OPENCODE_URL: url,
    OPENCODE_SERVER_PASSWORD: SECRET,
    ...extra,
  });
}

before(async () => {
  fake = await startFakeOpenCode({ password: SECRET });
  client = createOpenCodeClient(testConfig(fake.url));
});

after(async () => {
  await fake.close();
});

test("createSession posts location, title, agent and the model split into providerID/id", async () => {
  fake.requests.length = 0;
  const session = await client.createSession({
    directory: "/tmp/project",
    title: "Audit",
    agent: "build",
    model: "acme/big-model",
  });
  assert.match(session.id, /^ses_/);
  assert.equal(session.title, "Audit");
  assert.equal(session.directory, "/tmp/project");
  assert.equal(typeof session.createdAt, "string");
  assert.equal(typeof session.updatedAt, "string");

  const req = fake.requests[0];
  assert.equal(req.method, "POST");
  assert.equal(req.url, "/api/session");
  assert.equal(req.authorized, true);
  assert.equal("authorization" in req.headers, false);
  assert.deepEqual(JSON.parse(req.body), {
    location: { directory: "/tmp/project" },
    title: "Audit",
    agent: "build",
    model: { providerID: "acme", id: "big-model" },
  });
});

test("listSessions filters by the exact directory query parameter", async () => {
  const a = await client.createSession({ directory: "/tmp/a" });
  const b = await client.createSession({ directory: "/tmp/b" });

  fake.requests.length = 0;
  const forA = await client.listSessions({ directory: "/tmp/a" });
  assert.deepEqual(forA.map((s) => s.id), [a.id]);
  assert.equal(fake.requests[0].method, "GET");
  assert.equal(fake.requests[0].url, "/api/session?directory=%2Ftmp%2Fa");

  fake.requests.length = 0;
  const all = await client.listSessions();
  assert.ok(all.some((s) => s.id === a.id));
  assert.ok(all.some((s) => s.id === b.id));
  assert.equal(fake.requests[0].url, "/api/session");
});

test("sendPrompt posts text only to the documented prompt route", async () => {
  const session = await client.createSession({ directory: "/tmp/prompt" });
  fake.requests.length = 0;
  await client.sendPrompt(session.id, { text: "hello" });
  const req = fake.requests[0];
  assert.equal(req.method, "POST");
  assert.equal(req.url, `/api/session/${session.id}/prompt`);
  assert.deepEqual(JSON.parse(req.body), { text: "hello" });
});

test("getStatus reports busy from active and error from the session record", async () => {
  const session = await client.createSession({ directory: "/tmp/status" });

  fake.setStatus(session.id, "busy");
  fake.requests.length = 0;
  const busy = await client.getStatus(session.id);
  assert.equal(busy.id, session.id);
  assert.equal(busy.state, "busy");
  assert.equal(fake.requests[0].method, "GET");
  assert.equal(fake.requests[0].url, "/api/session/active");
  assert.equal(fake.requests[0].authorized, true);
  assert.equal("authorization" in fake.requests[0].headers, false);

  fake.setStatus(session.id, "idle");
  const idle = await client.getStatus(session.id);
  assert.equal(idle.state, "idle");

  fake.setStatus(session.id, "error");
  fake.requests.length = 0;
  const error = await client.getStatus(session.id);
  assert.equal(error.id, session.id);
  assert.equal(error.state, "error");
  assert.equal(fake.requests[0].url, "/api/session/active");
  assert.equal(fake.requests[1].method, "GET");
  assert.equal(fake.requests[1].url, `/api/session/${session.id}`);
});

test("getMessages maps user and assistant messages and passes limit", async () => {
  const session = await client.createSession({ directory: "/tmp/messages" });
  fake.addMessages(session.id, [
    { id: "msg_user", type: "user", text: "hi", time: { created: 1000 } },
    {
      id: "msg_asst",
      type: "assistant",
      time: { created: 2000 },
      content: [
        { type: "text", text: "hello" },
        {
          type: "tool",
          name: "bash",
          state: {
            status: "completed",
            input: {},
            content: [{ type: "text", text: "tool output" }],
          },
        },
      ],
    },
  ]);
  fake.requests.length = 0;
  const messages = await client.getMessages(session.id, { limit: 2 });
  assert.equal(fake.requests[0].method, "GET");
  assert.equal(fake.requests[0].url, `/api/session/${session.id}/message?order=desc&limit=2`);
  assert.equal(fake.requests[0].authorized, true);
  assert.equal("authorization" in fake.requests[0].headers, false);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].id, "msg_user");
  assert.equal(messages[0].role, "user");
  assert.deepEqual(messages[0].parts, [{ type: "text", text: "hi" }]);
  assert.equal(messages[1].role, "assistant");
  assert.deepEqual(messages[1].parts, [
    { type: "text", text: "hello" },
    { type: "tool", tool: "bash", output: "tool output" },
  ]);
});

test("getMessages returns the newest page of a long session oldest to newest", async () => {
  const session = await client.createSession({ directory: "/tmp/long" });
  fake.addMessages(
    session.id,
    Array.from({ length: 120 }, (_, i) => ({ id: `msg_${i + 1}`, type: "user", text: `m${i + 1}` })),
  );
  const limited = await client.getMessages(session.id, { limit: 3 });
  assert.deepEqual(
    limited.map((m) => m.id),
    ["msg_118", "msg_119", "msg_120"],
  );
  fake.requests.length = 0;
  const page = await client.getMessages(session.id);
  assert.equal(fake.requests[0].url, `/api/session/${session.id}/message?order=desc`);
  assert.equal(page.length, 50);
  assert.equal(page[0].id, "msg_71");
  assert.equal(page[49].id, "msg_120");
});

test("abort posts to the interrupt route", async () => {
  const session = await client.createSession({ directory: "/tmp/abort" });
  fake.setStatus(session.id, "busy");
  fake.requests.length = 0;
  await client.abort(session.id);
  assert.equal(fake.requests[0].method, "POST");
  assert.equal(fake.requests[0].url, `/api/session/${session.id}/interrupt`);
  assert.equal(fake.requests[0].authorized, true);
  assert.equal(fake.requests[0].body, "");
});

test("bearer token is used when no password is set", async () => {
  const tokenFake = await startFakeOpenCode({ token: "tok-secret-xyz" });
  try {
    const config = loadConfig({ OPENCODE_URL: tokenFake.url, OPENCODE_TOKEN: "tok-secret-xyz" });
    const tokenClient = createOpenCodeClient(config);
    await tokenClient.createSession({ directory: "/tmp/token" });
    assert.equal(tokenFake.requests[0].authorized, true);
    assert.equal(JSON.stringify(tokenFake.requests).includes("tok-secret-xyz"), false);
  } finally {
    await tokenFake.close();
  }
});

test("a 500 response throws OpenCodeError with the status and without secrets", async () => {
  const server = http.createServer((req, res) => {
    req.resume();
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: `boom ${SECRET}` }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    const failingClient = createOpenCodeClient(testConfig(`http://127.0.0.1:${address.port}`));
    await assert.rejects(
      () => failingClient.listSessions(),
      (err: unknown) => {
        assert.ok(err instanceof OpenCodeError);
        assert.equal(err.status, 500);
        assert.match(err.message, /GET \/api\/session failed: 500/);
        assert.equal(err.message.includes(SECRET), false);
        return true;
      },
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a request that times out throws using the timeoutMs constructor option", async () => {
  const server = http.createServer(() => {
    // never answer
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    const hangingClient = new OpenCodeV2Client(
      testConfig(`http://127.0.0.1:${address.port}`),
      fetch,
      { timeoutMs: 50 },
    );
    await assert.rejects(() => hangingClient.listSessions());
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("createOpenCodeClient refuses OPENCODE_API=v1 with the exact message", () => {
  assert.throws(
    () => createOpenCodeClient(testConfig(fake.url, { OPENCODE_API: "v1" })),
    /OpenCode API v1 is not implemented; set OPENCODE_API=v2/,
  );
});
