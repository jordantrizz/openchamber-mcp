import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { loadConfig } from "../src/config.js";
import { startFakeOpenCode, type FakeOpenCode } from "./helpers/fake-opencode.js";
import { callJson, connect } from "./helpers/mcp.js";
import { makeFakeGh } from "./helpers/fake-gh.js";
import { makeBareRepo, makeRemotes } from "./helpers/git-fixtures.js";

const execFileAsync = promisify(execFile);

const SECRET_GH = "gh-secret-value-xyz";
const SECRET_PASSWORD = "pw-secret-value-xyz";

let base: string;
let baseEnv: NodeJS.ProcessEnv;
let remotes: { root: string; baseUrl: string };
let bareApp: string;
let bareWorker: string;
let fake: FakeOpenCode;
let client: Client;
let restrictedClient: Client;

function assertNoSecrets(value: unknown): void {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  assert.equal(text.includes(SECRET_GH), false, "GH_TOKEN leaked into output");
  assert.equal(text.includes(SECRET_PASSWORD), false, "password leaked into output");
}

function resultText(result: unknown): string {
  const r = result as { content?: Array<{ type: string; text?: string }> };
  return (r.content ?? []).map((item) => item.text ?? "").join("");
}

async function pushNewCommit(bare: string, filename: string): Promise<string> {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-push-"));
  try {
    await execFileAsync("git", ["clone", bare, work]);
    await fs.writeFile(path.join(work, filename), "change\n");
    await execFileAsync("git", ["add", filename], { cwd: work });
    await execFileAsync(
      "git",
      [
        "-c", "user.name=test",
        "-c", "user.email=test@example.com",
        "-c", "commit.gpgsign=false",
        "commit", "-m", `Add ${filename}`,
      ],
      { cwd: work },
    );
    await execFileAsync("git", ["push"], {
      cwd: work,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: work });
    return stdout.trim();
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

before(async () => {
  remotes = await makeRemotes();
  bareApp = await makeBareRepo(remotes.root, "acme", "app");
  bareWorker = await makeBareRepo(remotes.root, "acme", "worker");
  base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-tools-"));
  fake = await startFakeOpenCode({ password: SECRET_PASSWORD });
  const env: NodeJS.ProcessEnv = {
    PROJECTS_DIR: base,
    GIT_BASE_URL: remotes.baseUrl,
    OPENCODE_URL: fake.url,
    OPENCODE_SERVER_PASSWORD: SECRET_PASSWORD,
    GH_TOKEN: SECRET_GH,
    GH_BIN: "/nonexistent/gh",
  };
  baseEnv = env;
  const config = loadConfig(env);
  client = await connect(config);
  restrictedClient = await connect(loadConfig({ ...env, ALLOWED_OWNERS: "acme" }));
});

after(async () => {
  await client.close().catch(() => {});
  await restrictedClient.close().catch(() => {});
  await fake.close();
  await fs.rm(base, { recursive: true, force: true });
  await fs.rm(remotes.root, { recursive: true, force: true });
});

test("tools/list lists the tools with Example in each description", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "agent_list",
    "health",
    "job_list",
    "job_status",
    "model_list",
    "org_audit",
    "org_clone",
    "project_clone",
    "project_list",
    "project_pull",
    "project_start",
    "session_abort",
    "session_create",
    "session_list",
    "session_message",
    "session_messages",
    "session_prompt",
    "session_status",
  ]);
  for (const tool of tools) {
    assert.match(tool.description ?? "", /Example/);
  }
});

test("job_status reports unknown ids with isError and job_list returns empty state", async () => {
  const unknown = await client.callTool({
    name: "job_status",
    arguments: { job_id: "job_doesnotexist" },
  });
  assert.equal(unknown.isError, true);
  assert.match(resultText(unknown), /Unknown job_id: job_doesnotexist/);

  const listed = (await callJson(client, "job_list", {})) as { jobs: unknown[] };
  assert.deepEqual(listed.jobs, []);
});

test("project_clone works for owner/repo and for a full URL", async () => {
  const first = (await callJson(client, "project_clone", { repo: "acme/app" })) as {
    path: string;
    remote: string;
    branch: string;
    commit: string;
  };
  assertNoSecrets(first);
  assert.equal(first.path, path.join(base, "app"));
  assert.equal(first.branch, "main");
  assert.match(first.commit, /^[0-9a-f]{40}$/);
  assert.match(first.remote, /acme\/app/);

  const second = (await callJson(client, "project_clone", {
    repo: `${remotes.baseUrl}/acme/app`,
    name: "app-url",
  })) as { path: string; branch: string };
  assertNoSecrets(second);
  assert.equal(second.path, path.join(base, "app-url"));
  assert.equal(second.branch, "main");
});

test("project_clone refuses outside dest, disallowed owners and existing folders", async () => {
  const outside = await client.callTool({
    name: "project_clone",
    arguments: { repo: "acme/app", dest: "/etc" },
  });
  assert.equal(outside.isError, true);
  assert.match(resultText(outside), /outside PROJECTS_DIR/);
  assertNoSecrets(resultText(outside));

  const owner = await restrictedClient.callTool({
    name: "project_clone",
    arguments: { repo: "other/app" },
  });
  assert.equal(owner.isError, true);
  assert.match(resultText(owner), /ALLOWED_OWNERS/);

  const existing = await client.callTool({
    name: "project_clone",
    arguments: { repo: "acme/app" },
  });
  assert.equal(existing.isError, true);
  assert.match(resultText(existing), /already exists/);
});

test("project_list shows the clone clean and then dirty after a file is written", async () => {
  const beforeList = (await callJson(client, "project_list", {})) as Array<{
    path: string;
    remote: string | null;
    branch: string | null;
    dirty: boolean;
  }>;
  assertNoSecrets(beforeList);
  const entry = beforeList.find((item) => item.path === path.join(base, "app"));
  assert.ok(entry, "clone should be listed");
  assert.equal(entry.dirty, false);
  assert.equal(entry.branch, "main");
  assert.match(entry.remote ?? "", /acme\/app/);

  await fs.writeFile(path.join(base, "app", "new-file.txt"), "dirty\n");
  const afterList = (await callJson(client, "project_list", {})) as Array<{
    path: string;
    dirty: boolean;
  }>;
  const dirtyEntry = afterList.find((item) => item.path === path.join(base, "app"));
  assert.equal(dirtyEntry?.dirty, true);
});

test("project_pull pulls a new commit from the bare remote", async () => {
  const commit = await pushNewCommit(bareApp, "pulled.txt");
  const result = (await callJson(client, "project_pull", { path: "app" })) as {
    results: Array<{ path: string; ok: boolean; summary?: string; error?: string }>;
  };
  assertNoSecrets(result);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].path, path.join(base, "app"));
  assert.equal(result.results[0].ok, true);
  await fs.access(path.join(base, "app", "pulled.txt"));
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
    cwd: path.join(base, "app"),
  });
  assert.equal(stdout.trim(), commit);
});

test("project_pull pulls two repos in an org-style folder", async () => {
  const appClone = (await callJson(client, "project_clone", {
    repo: "acme/app",
    dest: "audit",
  })) as { path: string };
  assert.equal(appClone.path, path.join(base, "audit", "app"));
  const workerClone = (await callJson(client, "project_clone", {
    repo: "acme/worker",
    dest: "audit",
  })) as { path: string };
  assert.equal(workerClone.path, path.join(base, "audit", "worker"));

  await pushNewCommit(bareApp, "audit-app.txt");
  await pushNewCommit(bareWorker, "audit-worker.txt");

  const result = (await callJson(client, "project_pull", { path: "audit" })) as {
    results: Array<{ path: string; ok: boolean; summary?: string; error?: string }>;
  };
  assertNoSecrets(result);
  assert.equal(result.results.length, 2);
  for (const item of result.results) {
    assert.equal(item.ok, true, item.error);
  }
  assert.deepEqual(
    result.results.map((item) => item.path).sort(),
    [path.join(base, "audit", "app"), path.join(base, "audit", "worker")].sort(),
  );
  await fs.access(path.join(base, "audit", "app", "audit-app.txt"));
  await fs.access(path.join(base, "audit", "worker", "audit-worker.txt"));
});

test("health reports git, missing gh, fake OpenCode and redacted config without secrets", async () => {
  const health = (await callJson(client, "health", {})) as {
    projectsDir: { path: string; exists: boolean; writable: boolean };
    git: { ok: boolean; version?: string };
    gh: { ok: boolean; version?: string; authenticated?: boolean };
    opencode: { url: string; ok: boolean; status?: number; error?: string };
    config: Record<string, unknown>;
  };
  assertNoSecrets(health);
  assert.equal(health.projectsDir.path, base);
  assert.equal(health.projectsDir.exists, true);
  assert.equal(health.projectsDir.writable, true);
  assert.equal(health.git.ok, true);
  assert.equal(health.gh.ok, false);
  assert.equal(health.opencode.url, fake.url);
  assert.equal(health.opencode.ok, true);
  assert.equal(health.config.ghToken, "set");
  assert.equal(health.config.opencodePassword, "set");

  const infoRequests = fake.requests.filter((req) => req.method === "GET" && req.url === "/api/info");
  assert.ok(infoRequests.length >= 1, "health should call GET /api/info");
  assert.equal("authorization" in infoRequests[0].headers, false);
  assertNoSecrets(fake.requests);
});

test("org_clone runs as a job and job_status reports cloned, failed and skipped lists", async () => {
  await makeBareRepo(remotes.root, "acme", "extra");
  const ghDir = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-gh-tools-"));
  const ghPath = await makeFakeGh(ghDir, [
    { name: "app", isFork: false, isArchived: false },
    { name: "extra", isFork: false, isArchived: false },
    { name: "fork", isFork: true, isArchived: false },
    { name: "ghost", isFork: false, isArchived: false },
  ]);
  const orgClient = await connect(loadConfig({ ...baseEnv, GH_BIN: ghPath }));
  try {
    const started = (await callJson(orgClient, "org_clone", {
      owner: "acme",
      dest: "org-audit",
    })) as { job_id: string; dest: string };
    assert.match(started.job_id, /^job_[0-9a-f]{12}$/);
    assert.equal(started.dest, path.join(base, "org-audit"));

    let status: {
      state: string;
      error?: string;
      result?: {
        dest: string;
        cloned: Array<{ repo: string; path: string; commit: string }>;
        skipped: Array<{ repo: string; reason: string }>;
        failed: Array<{ repo: string; error: string }>;
      };
    } = { state: "running" };
    for (let attempt = 0; attempt < 100; attempt++) {
      status = (await callJson(orgClient, "job_status", {
        job_id: started.job_id,
      })) as typeof status;
      if (status.state === "done" || status.state === "failed") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(status.state, "done", status.error);
    assertNoSecrets(status);
    const result = status.result!;
    assert.equal(result.dest, path.join(base, "org-audit"));
    assert.deepEqual(result.cloned.map((item) => item.repo), ["app", "extra"]);
    for (const item of result.cloned) {
      assert.equal(item.path, path.join(base, "org-audit", item.repo));
      assert.match(item.commit, /^[0-9a-f]{40}$/);
    }
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.failed.map((item) => item.repo), ["ghost"]);

    const listed = (await callJson(orgClient, "job_list", {})) as {
      jobs: Array<Record<string, unknown>>;
    };
    const entry = listed.jobs.find((job) => job.id === started.job_id);
    assert.ok(entry, "job should be listed");
    assert.equal(entry.state, "done");
    assert.equal("result" in entry, false);
    assertNoSecrets(listed);
  } finally {
    await orgClient.close().catch(() => {});
    await fs.rm(ghDir, { recursive: true, force: true });
  }
});
