import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { loadConfig } from "../src/config.js";
import type { SessionMessage } from "../src/opencode/types.js";
import { startFakeOpenChamber, type FakeOpenChamber } from "./helpers/fake-openchamber.js";
import { startFakeOpenCode, type FakeOpenCode } from "./helpers/fake-opencode.js";
import { callJson, connect } from "./helpers/mcp.js";

const SECRET_PASSWORD = "pw-secret-value-xyz";
const SECRET_OC_TOKEN = "oc-secret-token-xyz";

let base: string;
let fakeOpenCode: FakeOpenCode;
let fakeOpenChamber: FakeOpenChamber;
let client: Client;
let clientNoOc: Client;
const seen: unknown[] = [];

function assertNoSecrets(value: unknown): void {
  const text = JSON.stringify(value);
  assert.equal(text.includes(SECRET_PASSWORD), false, "OpenCode password leaked");
  assert.equal(text.includes(SECRET_OC_TOKEN), false, "OpenChamber token leaked");
}

function resultText(result: unknown): string {
  const r = result as { content?: Array<{ type: string; text?: string }> };
  return (r.content ?? []).map((item) => item.text ?? "").join("");
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = await callJson(client, name, args);
  seen.push(result);
  return result;
}

async function callRaw(c: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await c.callTool({ name, arguments: args });
  seen.push(result);
  return result;
}

async function waitJob(c: Client, jobId: string): Promise<any> {
  let status: any = { state: "running" };
  for (let attempt = 0; attempt < 200; attempt++) {
    status = await callJson(c, "job_status", { job_id: jobId });
    if (status.state === "done" || status.state === "failed") return status;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return status;
}

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-sessions-"));
  await fs.mkdir(path.join(base, "demo"));
  await fs.mkdir(path.join(base, "other"));
  await fs.mkdir(path.join(base, "status-folder"));
  fakeOpenCode = await startFakeOpenCode({ password: SECRET_PASSWORD });
  fakeOpenChamber = await startFakeOpenChamber({ token: SECRET_OC_TOKEN });
  const env: NodeJS.ProcessEnv = {
    PROJECTS_DIR: base,
    OPENCODE_URL: fakeOpenCode.url,
    OPENCODE_SERVER_PASSWORD: SECRET_PASSWORD,
    OPENCHAMBER_URL: fakeOpenChamber.url,
    OPENCHAMBER_TOKEN: SECRET_OC_TOKEN,
  };
  client = await connect(loadConfig(env), { sessionWait: { pollMs: 10 } });
  clientNoOc = await connect(
    loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: fakeOpenCode.url,
      OPENCODE_SERVER_PASSWORD: SECRET_PASSWORD,
    }),
    { sessionWait: { pollMs: 10 } },
  );
});

after(async () => {
  await client.close().catch(() => {});
  await clientNoOc.close().catch(() => {});
  await fakeOpenCode.close();
  await fakeOpenChamber.close();
  await fs.rm(base, { recursive: true, force: true });
});

test("session_create with a prompt records both OpenCode requests and registers in OpenChamber", async () => {
  fakeOpenCode.requests.length = 0;
  fakeOpenChamber.requests.length = 0;
  const resolved = path.join(base, "demo");
  const out = await call("session_create", {
    directory: "demo",
    title: "Audit",
    prompt: "Audit these repos",
  });
  assert.match(out.sessionId, /^ses_/);
  assert.equal(out.directory, resolved);
  assert.equal(out.title, "Audit");
  assert.equal(out.prompted, true);
  assert.deepEqual(out.openchamber, { status: "registered", directory: resolved });
  assertNoSecrets(out);

  const createReq = fakeOpenCode.requests.find(
    (r) => r.method === "POST" && r.url === "/api/session",
  );
  assert.ok(createReq, "create request recorded");
  assert.equal(createReq.authorized, true);
  assert.deepEqual(JSON.parse(createReq.body), {
    location: { directory: resolved },
    title: "Audit",
  });
  const promptReq = fakeOpenCode.requests.find(
    (r) => r.method === "POST" && r.url === `/api/session/${out.sessionId}/prompt`,
  );
  assert.ok(promptReq, "prompt request recorded");
  assert.deepEqual(JSON.parse(promptReq.body), { text: "Audit these repos" });

  assert.equal(fakeOpenChamber.requests.length, 1);
  const ocReq = fakeOpenChamber.requests[0];
  assert.equal(ocReq.method, "POST");
  assert.equal(ocReq.url, "/api/projects/session-directory");
  assert.equal(ocReq.authorized, true);
  assert.equal("authorization" in ocReq.headers, false);
  assert.deepEqual(JSON.parse(ocReq.body), { sessionId: out.sessionId, directory: resolved });
  assertNoSecrets(fakeOpenChamber.requests);
  assertNoSecrets(fakeOpenCode.requests);
});

test("session_create sends agent and model on create and text only on prompt", async () => {
  fakeOpenCode.requests.length = 0;
  const resolved = path.join(base, "demo");
  const out = await call("session_create", {
    directory: "demo",
    agent: "build",
    model: "acme/big-model",
    prompt: "Audit with the selected agent",
  });
  assert.match(out.sessionId, /^ses_/);
  assertNoSecrets(out);

  const createReq = fakeOpenCode.requests.find(
    (r) => r.method === "POST" && r.url === "/api/session",
  );
  assert.ok(createReq, "create request recorded");
  assert.deepEqual(JSON.parse(createReq.body), {
    location: { directory: resolved },
    agent: "build",
    model: { providerID: "acme", id: "big-model" },
  });
  const promptReq = fakeOpenCode.requests.find(
    (r) => r.method === "POST" && r.url === `/api/session/${out.sessionId}/prompt`,
  );
  assert.ok(promptReq, "prompt request recorded");
  assert.deepEqual(JSON.parse(promptReq.body), { text: "Audit with the selected agent" });
});

test("session_create without OpenChamber config reports registration was not done", async () => {
  fakeOpenChamber.requests.length = 0;
  const raw = await callRaw(clientNoOc, "session_create", { directory: "demo" });
  assert.notEqual(raw.isError, true);
  const out = JSON.parse(resultText(raw));
  assert.equal(out.prompted, false);
  assert.equal(out.openchamber.status, "not_configured");
  assert.match(out.openchamber.reason, /registration was not done/i);
  assert.equal(fakeOpenChamber.requests.length, 0);
  assertNoSecrets(out);
});

test("session_create refuses paths outside PROJECTS_DIR and missing folders with no request", async () => {
  fakeOpenCode.requests.length = 0;
  const outside = await callRaw(client, "session_create", { directory: "/etc" });
  assert.equal(outside.isError, true);
  assert.match(resultText(outside), /outside PROJECTS_DIR/);
  assert.equal(fakeOpenCode.requests.length, 0);
  assertNoSecrets(resultText(outside));

  const missing = await callRaw(client, "session_create", { directory: "missing-folder" });
  assert.equal(missing.isError, true);
  assert.match(resultText(missing), /Refused: missing-folder does not exist/);
  assert.equal(fakeOpenCode.requests.length, 0);
  assertNoSecrets(resultText(missing));
});

test("session_create reports OpenChamber trust_required", async () => {
  const trustFake = await startFakeOpenChamber({ token: SECRET_OC_TOKEN, trustRequired: true });
  const trustClient = await connect(
    loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: fakeOpenCode.url,
      OPENCODE_SERVER_PASSWORD: SECRET_PASSWORD,
      OPENCHAMBER_URL: trustFake.url,
      OPENCHAMBER_TOKEN: SECRET_OC_TOKEN,
    }),
    { sessionWait: { pollMs: 10 } },
  );
  try {
    const out = (await callJson(trustClient, "session_create", { directory: "demo" })) as any;
    assert.equal(out.openchamber.status, "trust_required");
    assert.match(out.openchamber.reason, /trusted/i);
    assertNoSecrets(out);
  } finally {
    await trustClient.close().catch(() => {});
    await trustFake.close();
  }
});

test("session_prompt with wait finishes as a job with the assistant echo message", async () => {
  const created = await call("session_create", { directory: "demo" });
  const started = await call("session_prompt", {
    sessionId: created.sessionId,
    prompt: "hello",
    wait: true,
  });
  assert.equal(started.sessionId, created.sessionId);
  assert.match(started.job_id, /^job_[0-9a-f]{12}$/);

  const status = await waitJob(client, started.job_id);
  assert.equal(status.state, "done", status.error);
  seen.push(status);
  assertNoSecrets(status);
  assert.equal(status.result.state, "idle");
  const trimmed = status.result.messages as {
    messages: SessionMessage[];
    truncated: boolean;
    omitted: number;
  };
  assert.ok(Array.isArray(trimmed.messages));
  const assistant = trimmed.messages.find((m) => m.role === "assistant");
  assert.ok(assistant, "assistant message present");
  assert.ok(assistant.parts.some((p) => p.type === "text" && p.text === "echo: hello"));
});

test("session_prompt without wait returns sent", async () => {
  const created = await call("session_create", { directory: "demo" });
  const out = await call("session_prompt", { sessionId: created.sessionId, prompt: "quick" });
  assert.deepEqual(out, { sessionId: created.sessionId, sent: true });
  assertNoSecrets(out);
});

test("session_prompt wait times out without aborting the session", async () => {
  const busyFake = await startFakeOpenCode({ password: SECRET_PASSWORD, busyMs: 60000 });
  let tick = 0;
  const timeoutClient = await connect(
    loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: busyFake.url,
      OPENCODE_SERVER_PASSWORD: SECRET_PASSWORD,
    }),
    {
      sessionWait: {
        pollMs: 5,
        now: () => {
          const value = tick;
          tick += 1000;
          return value;
        },
      },
    },
  );
  try {
    const created = (await callJson(timeoutClient, "session_create", { directory: "demo" })) as {
      sessionId: string;
    };
    const started = (await callJson(timeoutClient, "session_prompt", {
      sessionId: created.sessionId,
      prompt: "run forever",
      wait: true,
      timeoutSec: 5,
    })) as { job_id: string };
    const status = await waitJob(timeoutClient, started.job_id);
    seen.push(status);
    assert.equal(status.state, "failed");
    assert.match(status.error, /timed out after 5 s/);
    assert.equal(
      busyFake.requests.some((r) => r.url.endsWith("/interrupt")),
      false,
      "timeout must not abort the session",
    );
    assertNoSecrets(status);
  } finally {
    await timeoutClient.close().catch(() => {});
    await busyFake.close();
  }
});

test("session_status reports one session and every session in a folder", async () => {
  const created = await call("session_create", { directory: "status-folder" });
  fakeOpenCode.setStatus(created.sessionId, "idle");
  const single = await call("session_status", { sessionId: created.sessionId });
  assert.equal(single.id, created.sessionId);
  assert.equal(single.state, "idle");

  fakeOpenCode.setStatus(created.sessionId, "busy");
  const busy = await call("session_status", { sessionId: created.sessionId });
  assert.equal(busy.state, "busy");
  fakeOpenCode.setStatus(created.sessionId, "idle");

  const folder = await call("session_status", { directory: "status-folder" });
  assert.equal(folder.directory, path.join(base, "status-folder"));
  assert.ok(Array.isArray(folder.statuses));
  assert.ok(folder.statuses.some((s: { id: string }) => s.id === created.sessionId));

  const neither = await callRaw(client, "session_status", {});
  assert.equal(neither.isError, true);
  const both = await callRaw(client, "session_status", {
    sessionId: created.sessionId,
    directory: "status-folder",
  });
  assert.equal(both.isError, true);
});

test("session_messages returns trimmed recent messages", async () => {
  const created = await call("session_create", { directory: "demo" });
  fakeOpenCode.addMessages(
    created.sessionId,
    Array.from({ length: 15 }, (_, i) => {
      if (i % 2 === 1) {
        return { type: "user", text: `message ${i + 1}` };
      }
      return {
        type: "assistant",
        content: [
          { type: "text", text: i === 14 ? "z".repeat(10000) : `message ${i + 1}` },
        ],
      };
    }),
  );
  const out = await call("session_messages", { sessionId: created.sessionId, limit: 5 });
  assert.equal(out.messages.length, 5);
  // Only limit+1 messages are read, so omitted is a lower bound that says older ones exist.
  assert.equal(out.omitted, 1);
  assert.equal(out.truncated, true);
  assert.equal(out.messages[4].role, "assistant");
  assert.equal(out.messages[4].parts[0].text, `${"z".repeat(2000)}… [cut 8000 chars]`);
  assertNoSecrets(out);
});

function numberedMessages(count: number) {
  return Array.from({ length: count }, (_, i) => ({ type: "user", text: `message ${i + 1}` }));
}

function texts(out: any): string[] {
  return out.messages.map((m: SessionMessage) => m.parts[0].text);
}

test("session_messages returns the newest messages of a session longer than one page", async () => {
  const created = await call("session_create", { directory: "demo" });
  fakeOpenCode.addMessages(created.sessionId, numberedMessages(120));
  fakeOpenCode.requests.length = 0;
  const out = await call("session_messages", { sessionId: created.sessionId, limit: 2 });
  const listed = fakeOpenCode.requests.find((r) => r.url.includes("/message?"));
  assert.equal(listed?.url, `/api/session/${created.sessionId}/message?order=desc&limit=3`);
  assert.deepEqual(texts(out), ["message 119", "message 120"]);
  assert.equal(out.omitted, 1);
  assert.equal(out.truncated, true);

  const max = await call("session_messages", { sessionId: created.sessionId, limit: 50 });
  assert.equal(max.messages.length, 50);
  assert.equal(texts(max)[0], "message 71");
  assert.equal(texts(max)[49], "message 120");
  assert.equal(max.omitted, 1);
  assert.equal(max.truncated, true);

  const fallback = await call("session_messages", { sessionId: created.sessionId });
  assert.deepEqual(texts(fallback), numberedMessages(120).slice(-10).map((m) => m.text));
  assertNoSecrets(out);
});

test("session_messages returns a short session unchanged with nothing omitted", async () => {
  const created = await call("session_create", { directory: "demo" });
  fakeOpenCode.addMessages(created.sessionId, numberedMessages(3));
  const out = await call("session_messages", { sessionId: created.sessionId, limit: 10 });
  assert.deepEqual(texts(out), ["message 1", "message 2", "message 3"]);
  assert.equal(out.omitted, 0);
  assert.equal(out.truncated, false);

  const exact = await call("session_messages", { sessionId: created.sessionId, limit: 3 });
  assert.deepEqual(texts(exact), ["message 1", "message 2", "message 3"]);
  assert.equal(exact.omitted, 0);
  assert.equal(exact.truncated, false);
});

test("session_messages counts messages dropped by the size cap in omitted", async () => {
  const created = await call("session_create", { directory: "demo" });
  fakeOpenCode.addMessages(
    created.sessionId,
    Array.from({ length: 12 }, (_, i) => ({
      type: "assistant",
      content: [{ type: "text", text: `${i + 1} ${"y".repeat(1990)}` }],
    })),
  );
  const out = await call("session_messages", { sessionId: created.sessionId, limit: 12 });
  assert.ok(out.messages.length < 12);
  assert.ok(JSON.stringify(out.messages).length <= 20000);
  assert.equal(out.omitted, 12 - out.messages.length);
  assert.equal(out.truncated, true);
  assert.ok(out.messages[out.messages.length - 1].parts[0].text.startsWith("12 "));
});

test("session_abort posts to the interrupt route", async () => {
  const created = await call("session_create", { directory: "demo" });
  fakeOpenCode.setStatus(created.sessionId, "busy");
  fakeOpenCode.requests.length = 0;
  const out = await call("session_abort", { sessionId: created.sessionId });
  assert.deepEqual(out, { sessionId: created.sessionId, aborted: true });
  const req = fakeOpenCode.requests.find(
    (r) => r.method === "POST" && r.url === `/api/session/${created.sessionId}/interrupt`,
  );
  assert.ok(req, "interrupt request recorded");
  assert.equal((await fakeOpenCode.requests.filter((r) => r.url.endsWith("/interrupt"))).length, 1);
});

test("session_list filters by resolved folder and lists all without one", async () => {
  const other = await call("session_create", { directory: "other" });
  const demo = await call("session_create", { directory: "demo" });

  const filtered = await call("session_list", { directory: "other" });
  assert.ok(filtered.sessions.every((s: { directory: string }) => s.directory === path.join(base, "other")));
  assert.ok(filtered.sessions.some((s: { id: string }) => s.id === other.sessionId));
  assert.ok(!filtered.sessions.some((s: { id: string }) => s.id === demo.sessionId));

  const all = await call("session_list", {});
  assert.ok(all.sessions.some((s: { id: string }) => s.id === other.sessionId));
  assert.ok(all.sessions.some((s: { id: string }) => s.id === demo.sessionId));
});

test("no password or OpenChamber token value appears in any tool output", () => {
  assert.ok(seen.length > 0);
  assertNoSecrets(seen);
});
