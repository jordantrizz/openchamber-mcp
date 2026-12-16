import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { makeFakeGh } from "./helpers/fake-gh.js";
import { startFakeOpenCode, type FakeOpenCode } from "./helpers/fake-opencode.js";
import { makeBareRepo, makeRemotes } from "./helpers/git-fixtures.js";
import { callJson } from "./helpers/mcp.js";

const PASSWORD = "test-pass";

let remotes: { root: string; baseUrl: string };
let tempRoot: string;
let projectsDir: string;
let ghPath: string;
let fake: FakeOpenCode;

before(async () => {
  remotes = await makeRemotes();
  for (const name of ["api", "web"]) {
    await makeBareRepo(remotes.root, "acme", name);
  }
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-stdio-flows-"));
  projectsDir = path.join(tempRoot, "projects");
  await fs.mkdir(projectsDir, { recursive: true });
  ghPath = await makeFakeGh(path.join(tempRoot, "gh"), [
    { name: "api", isFork: false, isArchived: false },
    { name: "web", isFork: false, isArchived: false },
  ]);
  fake = await startFakeOpenCode({ password: PASSWORD });
});

after(async () => {
  await fake.close();
  await fs.rm(tempRoot, { recursive: true, force: true });
  await fs.rm(remotes.root, { recursive: true, force: true });
});

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value === undefined ||
      key === "GH_TOKEN" ||
      key === "GITHUB_TOKEN" ||
      key === "OPENCHAMBER_URL" ||
      key === "OPENCHAMBER_TOKEN" ||
      key === "OPENCODE_TOKEN"
    ) {
      continue;
    }
    env[key] = value;
  }
  env.PROJECTS_DIR = projectsDir;
  env.GIT_BASE_URL = remotes.baseUrl;
  env.GH_BIN = ghPath;
  env.ALLOWED_OWNERS = "acme";
  env.OPENCODE_URL = fake.url;
  env.OPENCODE_SERVER_USERNAME = "opencode";
  env.OPENCODE_SERVER_PASSWORD = PASSWORD;
  return env;
}

test("built server runs org_audit over stdio against the fixtures", async () => {
  const distEntry = path.resolve(process.cwd(), "dist", "index.js");
  await fs.access(distEntry);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [distEntry],
    env: childEnv(),
    stderr: "pipe",
  });
  const client = new Client({ name: "openchamber-mcp-stdio-flows-test", version: "0.0.0" });
  try {
    await client.connect(transport);
    const started = (await callJson(client, "org_audit", {
      owner: "acme",
      dest: "org-audit",
      prompt: "Audit over stdio",
    })) as { job_id: string; dest: string };
    assert.match(started.job_id, /^job_[0-9a-f]{12}$/);
    assert.equal(started.dest, path.join(projectsDir, "org-audit"));

    let status: {
      state: string;
      error?: string;
      result?: {
        clone: {
          cloned: Array<{ repo: string; path: string; commit: string }>;
          skipped: unknown[];
          failed: unknown[];
        };
        sessionId: string;
        directory: string;
      };
    } = { state: "running" };
    for (let attempt = 0; attempt < 200; attempt++) {
      status = (await callJson(client, "job_status", {
        job_id: started.job_id,
      })) as typeof status;
      if (status.state === "done" || status.state === "failed") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(status.state, "done", status.error);
    const result = status.result!;
    assert.match(result.sessionId, /^ses_/);
    assert.equal(result.directory, path.join(projectsDir, "org-audit"));
    assert.deepEqual(
      result.clone.cloned.map((item) => item.repo),
      ["api", "web"],
    );
    for (const item of result.clone.cloned) {
      assert.match(item.commit, /^[0-9a-f]{40}$/);
      await fs.access(path.join(item.path, ".git"));
    }
    assert.deepEqual(result.clone.skipped, []);
    assert.deepEqual(result.clone.failed, []);

    const createReq = fake.requests.find((r) => r.method === "POST" && r.url === "/api/session");
    assert.ok(createReq, "create request recorded");
    const createBody = JSON.parse(createReq.body);
    assert.equal(createBody.location.directory, path.join(projectsDir, "org-audit"));
    assert.equal(createBody.title, "Audit acme");
    const promptReq = fake.requests.find(
      (r) => r.method === "POST" && r.url === `/api/session/${result.sessionId}/prompt`,
    );
    assert.ok(promptReq, "prompt request recorded");
    assert.deepEqual(JSON.parse(promptReq.body), { text: "Audit over stdio" });
  } finally {
    await client.close().catch(() => {});
  }
});
