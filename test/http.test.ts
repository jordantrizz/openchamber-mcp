import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../src/config.js";
import { startHttpServer } from "../src/http.js";
import type { OpenCodeClient } from "../src/opencode/types.js";
import { callJson } from "./helpers/mcp.js";

const TOKEN = "http-secret-token-xyz";

interface RunningServer {
  url: string;
  close(): Promise<void>;
}

let base: string;
let server: RunningServer;
let client: Client;
let transport: StreamableHTTPClientTransport;

const stubOpenCode: OpenCodeClient = {
  health: async () => ({ ok: true, status: 200, version: "2.5.1" }),
  createSession: async () => ({ id: "ses_http0001", directory: base }),
  listSessions: async () => [],
  sendPrompt: async () => {},
  getStatus: async () => ({ id: "ses_http0001", state: "idle" }),
  getMessages: async () => [],
  abort: async () => {},
  getMessage: async () => { throw new Error("unused"); },
  getMessagesPage: async () => ({ messages: [] }),
  listAgents: async () => [],
  listModels: async () => [],
  getDefaultModel: async () => undefined,
};

function httpConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    MCP_TRANSPORT: "http",
    MCP_HTTP_TOKEN: TOKEN,
    MCP_HTTP_HOST: "127.0.0.1",
    MCP_HTTP_PORT: "0",
    PROJECTS_DIR: base,
    ...overrides,
  });
}

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-http-"));
  server = await startHttpServer(httpConfig(), {
    opencode: stubOpenCode,
    sessionWait: { pollMs: 5 },
  });
  transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
  });
  client = new Client({ name: "openchamber-mcp-http-test", version: "0.0.0" });
  await client.connect(transport);
});

after(async () => {
  await client.close().catch(() => {});
  await server?.close();
  await fs.rm(base, { recursive: true, force: true });
});

test("startHttpServer refuses to start without a token", async () => {
  await assert.rejects(
    () => startHttpServer(httpConfig({ MCP_HTTP_TOKEN: "" }), { opencode: stubOpenCode }),
    /MCP_HTTP_TOKEN is required for MCP_TRANSPORT=http/,
  );
});

test("POST /mcp without a token or with a wrong token gets 401 with Bearer challenge", async () => {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    },
  });
  const cases: Array<Record<string, string>> = [
    { "content-type": "application/json" },
    { "content-type": "application/json", authorization: "Bearer wrong-token" },
    { "content-type": "application/json", authorization: `Basic ${TOKEN}` },
  ];
  for (const headers of cases) {
    const res = await fetch(server.url, { method: "POST", headers, body });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("www-authenticate"), "Bearer");
    const text = await res.text();
    assert.equal(text.includes(TOKEN), false, "token leaked into 401 response");
  }
});

test("the right token lets an MCP client list the tools", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name);
  for (const name of ["health", "org_audit", "job_status", "session_create"]) {
    assert.ok(names.includes(name), `${name} is listed`);
  }
  assert.equal(JSON.stringify(names).includes(TOKEN), false, "token leaked into listTools");
});

test("a job started in one request is visible to job_status in a later request", async () => {
  const started = (await callJson(client, "session_prompt", {
    sessionId: "ses_http0001",
    prompt: "hello",
    wait: true,
  })) as { job_id: string };
  assert.match(started.job_id, /^job_[0-9a-f]{12}$/);
  const status = (await callJson(client, "job_status", { job_id: started.job_id })) as {
    id: string;
    kind: string;
    state: string;
  };
  assert.equal(status.id, started.job_id);
  assert.equal(status.kind, "session_wait");
  assert.equal(status.state, "done");
});

test("GET /other gets 404 with a valid token", async () => {
  const res = await fetch(new URL("/other", server.url), {
    method: "GET",
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(res.status, 404);
  const text = await res.text();
  assert.equal(text.includes(TOKEN), false, "token leaked into 404 response");
});
