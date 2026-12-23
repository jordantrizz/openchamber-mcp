import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { startHttpServer } from "../src/http.js";
import type { OpenCodeClient } from "../src/opencode/types.js";

const script = path.join(process.cwd(), "scripts", "healthcheck.mjs");

function runHealthcheck(port: number): Promise<number> {
  return new Promise((resolve) => {
    execFile(process.execPath, [script], { env: { ...process.env, MCP_HTTP_PORT: String(port) } }, (err) => {
      resolve(err ? (typeof err.code === "number" ? err.code : 1) : 0);
    });
  });
}

const stubOpenCode: OpenCodeClient = {
  health: async () => ({ ok: true, status: 200, version: "2.5.1" }),
  createSession: async () => ({ id: "ses_health0001", directory: os.tmpdir() }),
  listSessions: async () => [],
  sendPrompt: async () => {},
  getStatus: async () => ({ id: "ses_health0001", state: "idle" }),
  getMessages: async () => [],
  abort: async () => {},
  getMessage: async () => { throw new Error("unused"); },
  getMessagesPage: async () => ({ messages: [] }),
  listAgents: async () => [],
  listModels: async () => [],
  getDefaultModel: async () => undefined,
};

test("healthcheck passes while the HTTP server answers 401 without a token", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-health-"));
  const server = await startHttpServer(
    loadConfig({ MCP_TRANSPORT: "http", MCP_HTTP_TOKEN: "health-token", MCP_HTTP_HOST: "127.0.0.1", MCP_HTTP_PORT: "0", PROJECTS_DIR: base }),
    { opencode: stubOpenCode },
  );
  try {
    const port = Number(new URL(server.url).port);
    assert.equal(await runHealthcheck(port), 0);
  } finally {
    await server.close();
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("healthcheck fails when nothing listens on the port", async () => {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  assert.equal(await runHealthcheck(port), 1);
});
