import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { makeFakeGh } from "./helpers/fake-gh.js";
import { makeBareRepo, makeRemotes } from "./helpers/git-fixtures.js";
import { callJson } from "./helpers/mcp.js";

let remotes: { root: string; baseUrl: string };
let tempRoot: string;
let projectsDir: string;
let ghPath: string;

before(async () => {
  remotes = await makeRemotes();
  for (const name of ["api", "web", "app-cli"]) {
    await makeBareRepo(remotes.root, "acme", name);
  }
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-stdio-"));
  projectsDir = path.join(tempRoot, "projects");
  await fs.mkdir(projectsDir);
  ghPath = await makeFakeGh(path.join(tempRoot, "gh"), [
    { name: "api", isFork: false, isArchived: false },
    { name: "web", isFork: false, isArchived: false },
    { name: "app-cli", isFork: false, isArchived: false },
  ]);
});

after(async () => {
  await fs.rm(tempRoot, { recursive: true, force: true });
  await fs.rm(remotes.root, { recursive: true, force: true });
});

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key === "GH_TOKEN" || key === "GITHUB_TOKEN") continue;
    env[key] = value;
  }
  env.PROJECTS_DIR = projectsDir;
  env.GIT_BASE_URL = remotes.baseUrl;
  env.GH_BIN = ghPath;
  env.ALLOWED_OWNERS = "acme";
  return env;
}

test("built server clones an org as a background job over stdio", async () => {
  const distEntry = path.resolve(process.cwd(), "dist", "index.js");
  await fs.access(distEntry);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [distEntry],
    env: childEnv(),
    stderr: "pipe",
  });
  const client = new Client({ name: "openchamber-mcp-stdio-test", version: "0.0.0" });
  try {
    await client.connect(transport);
    const started = (await callJson(client, "org_clone", {
      owner: "acme",
      dest: "org-audit",
    })) as { job_id: string; dest: string };
    assert.match(started.job_id, /^job_[0-9a-f]{12}$/);
    assert.equal(started.dest, path.join(projectsDir, "org-audit"));

    let status: {
      state: string;
      error?: string;
      result?: {
        cloned: Array<{ repo: string; path: string; commit: string }>;
        skipped: Array<{ repo: string; reason: string }>;
        failed: Array<{ repo: string; error: string }>;
      };
    } = { state: "running" };
    for (let attempt = 0; attempt < 100; attempt++) {
      status = (await callJson(client, "job_status", {
        job_id: started.job_id,
      })) as typeof status;
      if (status.state === "done" || status.state === "failed") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(status.state, "done", status.error);
    const result = status.result!;
    assert.equal(result.cloned.length, 3);
    assert.deepEqual(result.cloned.map((item) => item.repo), ["api", "app-cli", "web"]);
    for (const item of result.cloned) {
      assert.equal(item.path, path.join(projectsDir, "org-audit", item.repo));
      assert.match(item.commit, /^[0-9a-f]{40}$/);
      await fs.access(path.join(item.path, ".git"));
    }
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.failed, []);
  } finally {
    await client.close().catch(() => {});
  }
});
