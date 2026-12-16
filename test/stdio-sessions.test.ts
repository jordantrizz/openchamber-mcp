import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startFakeOpenCode } from "./helpers/fake-opencode.js";
import { callJson } from "./helpers/mcp.js";

const PASSWORD = "test-pass";

test("built server creates and reads sessions over stdio against the fake server", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-stdio-sessions-"));
  const projectsDir = path.join(tempRoot, "projects");
  const demoDir = path.join(projectsDir, "demo");
  await fs.mkdir(demoDir, { recursive: true });
  const fake = await startFakeOpenCode({ password: PASSWORD });
  const distEntry = path.resolve(process.cwd(), "dist", "index.js");
  await fs.access(distEntry);

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value === undefined ||
      key === "OPENCHAMBER_URL" ||
      key === "OPENCHAMBER_TOKEN" ||
      key === "OPENCODE_TOKEN"
    ) {
      continue;
    }
    env[key] = value;
  }
  env.PROJECTS_DIR = projectsDir;
  env.OPENCODE_URL = fake.url;
  env.OPENCODE_SERVER_USERNAME = "opencode";
  env.OPENCODE_SERVER_PASSWORD = PASSWORD;

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [distEntry],
    env,
    stderr: "pipe",
  });
  const client = new Client({ name: "openchamber-mcp-stdio-test", version: "0.0.0" });
  try {
    await client.connect(transport);
    const created = (await callJson(client, "session_create", {
      directory: "demo",
      prompt: "Hello from stdio",
    })) as {
      sessionId: string;
      directory: string;
      prompted: boolean;
      openchamber: { status: string; reason?: string };
    };
    assert.match(created.sessionId, /^ses_/);
    assert.equal(created.directory, demoDir);
    assert.equal(created.prompted, true);
    assert.equal(created.openchamber.status, "not_configured");
    assert.match(created.openchamber.reason ?? "", /registration was not done/i);

    const listed = (await callJson(client, "session_list", { directory: "demo" })) as {
      sessions: Array<{ id: string; directory: string }>;
    };
    assert.equal(listed.sessions.length, 1);
    assert.equal(listed.sessions[0].id, created.sessionId);
    assert.equal(listed.sessions[0].directory, demoDir);

    const messages = (await callJson(client, "session_messages", {
      sessionId: created.sessionId,
    })) as {
      messages: Array<{ role: string; parts: Array<{ type: string; text?: string }> }>;
      truncated: boolean;
      omitted: number;
    };
    const userMessage = messages.messages.find((m) => m.role === "user");
    assert.ok(userMessage, "user prompt message present");
    assert.ok(
      userMessage.parts.some((p) => p.type === "text" && p.text === "Hello from stdio"),
      "user message holds the prompt text",
    );
  } finally {
    await client.close().catch(() => {});
    await fake.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
