import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { loadConfig } from "../src/config.js";
import type { OwnerRepo } from "../src/github.js";
import { makeFakeGh } from "./helpers/fake-gh.js";
import { startFakeOpenCode, type FakeOpenCode } from "./helpers/fake-opencode.js";
import { makeBareRepo, makeRemotes } from "./helpers/git-fixtures.js";
import { callJson, connect } from "./helpers/mcp.js";

const SECRET_PASSWORD = "pw-secret-value-xyz";

const goodRepos: OwnerRepo[] = [
  { name: "api", isFork: false, isArchived: false },
  { name: "web", isFork: false, isArchived: false },
];

const failingRepos: OwnerRepo[] = [
  { name: "missing-one", isFork: false, isArchived: false },
  { name: "missing-two", isFork: false, isArchived: false },
];

let remotes: { root: string; baseUrl: string };
let tempRoot: string;
let projectsDir: string;
let ghGood: string;
let ghFailing: string;
let fake: FakeOpenCode;
let clientGood: Client;
let clientFailing: Client;

function resultText(result: unknown): string {
  const r = result as { content?: Array<{ type: string; text?: string }> };
  return (r.content ?? []).map((item) => item.text ?? "").join("");
}

async function callRaw(c: Client, name: string, args: Record<string, unknown>) {
  return c.callTool({ name, arguments: args });
}

function makeConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    PROJECTS_DIR: projectsDir,
    GIT_BASE_URL: remotes.baseUrl,
    GH_BIN: ghGood,
    OPENCODE_URL: fake.url,
    OPENCODE_SERVER_PASSWORD: SECRET_PASSWORD,
    ALLOWED_OWNERS: "acme",
    ...overrides,
  });
}

async function waitJob(c: Client, jobId: string): Promise<any> {
  let status: any = { state: "running" };
  for (let attempt = 0; attempt < 300; attempt++) {
    status = await callJson(c, "job_status", { job_id: jobId });
    if (status.state === "done" || status.state === "failed") return status;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return status;
}

async function ghCalls(ghDir: string): Promise<string> {
  try {
    return await fs.readFile(path.join(ghDir, "calls.log"), "utf8");
  } catch {
    return "";
  }
}

before(async () => {
  remotes = await makeRemotes();
  await makeBareRepo(remotes.root, "acme", "api");
  await makeBareRepo(remotes.root, "acme", "web");
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-flows-"));
  projectsDir = path.join(tempRoot, "projects");
  await fs.mkdir(projectsDir, { recursive: true });
  ghGood = await makeFakeGh(path.join(tempRoot, "gh-good"), goodRepos);
  ghFailing = await makeFakeGh(path.join(tempRoot, "gh-failing"), failingRepos);
  fake = await startFakeOpenCode({ password: SECRET_PASSWORD });
  clientGood = await connect(makeConfig());
  clientFailing = await connect(makeConfig({ GH_BIN: ghFailing }));
});

after(async () => {
  await clientGood.close().catch(() => {});
  await clientFailing.close().catch(() => {});
  await fake.close();
  await fs.rm(tempRoot, { recursive: true, force: true });
  await fs.rm(remotes.root, { recursive: true, force: true });
});

test("org_audit clones the org and creates one session in dest with the prompt", async () => {
  fake.requests.length = 0;
  const dest = path.join(projectsDir, "acme-audit");
  const started = (await callJson(clientGood, "org_audit", {
    owner: "acme",
    dest: "acme-audit",
    prompt: "Audit",
    agent: "build",
    model: "acme/big-model",
  })) as { job_id: string };
  assert.match(started.job_id, /^job_[0-9a-f]{12}$/);

  const status = await waitJob(clientGood, started.job_id);
  assert.equal(status.state, "done", status.error);
  const result = status.result;
  assert.equal(result.directory, dest);
  assert.match(result.sessionId, /^ses_/);
  assert.deepEqual(
    result.clone.cloned.map((item: { repo: string }) => item.repo),
    ["api", "web"],
  );
  assert.deepEqual(result.clone.skipped, []);
  assert.deepEqual(result.clone.failed, []);
  for (const repo of ["api", "web"]) {
    await fs.access(path.join(dest, repo, ".git"));
  }

  const createReq = fake.requests.find((r) => r.method === "POST" && r.url === "/api/session");
  assert.ok(createReq, "create request recorded");
  assert.deepEqual(JSON.parse(createReq.body), {
    location: { directory: dest },
    title: "Audit acme",
    agent: "build",
    model: { providerID: "acme", id: "big-model" },
  });
  const promptReq = fake.requests.find(
    (r) => r.method === "POST" && r.url === `/api/session/${result.sessionId}/prompt`,
  );
  assert.ok(promptReq, "prompt request recorded");
  assert.deepEqual(JSON.parse(promptReq.body), { text: "Audit" });
});

test("org_audit still creates the session when every clone fails", async () => {
  fake.requests.length = 0;
  const started = (await callJson(clientFailing, "org_audit", {
    owner: "acme",
    dest: "failed-audit",
    prompt: "Audit despite failures",
  })) as { job_id: string };
  const status = await waitJob(clientFailing, started.job_id);
  assert.equal(status.state, "done", status.error);
  assert.deepEqual(status.result.clone.cloned, []);
  assert.deepEqual(status.result.clone.skipped, []);
  assert.deepEqual(
    status.result.clone.failed.map((item: { repo: string }) => item.repo),
    ["missing-one", "missing-two"],
  );
  const dest = path.join(projectsDir, "failed-audit");
  assert.equal(status.result.directory, dest);
  assert.match(status.result.sessionId, /^ses_/);

  const createReq = fake.requests.find((r) => r.method === "POST" && r.url === "/api/session");
  assert.ok(createReq, "create request recorded");
  assert.equal(JSON.parse(createReq.body).location.directory, dest);
  const promptReq = fake.requests.find(
    (r) => r.method === "POST" && r.url === `/api/session/${status.result.sessionId}/prompt`,
  );
  assert.ok(promptReq, "prompt request recorded");
  assert.deepEqual(JSON.parse(promptReq.body), { text: "Audit despite failures" });

  const { tools } = await clientGood.listTools();
  const description = tools.find((t) => t.name === "org_audit")?.description ?? "";
  assert.match(description, /even when/i);
});

test("project_start clones one repo and creates a session in the cloned path", async () => {
  fake.requests.length = 0;
  const out = (await callJson(clientGood, "project_start", {
    repo: "acme/api",
    prompt: "Review",
    agent: "build",
    model: "acme/big-model",
  })) as {
    path: string;
    remote: string;
    branch: string;
    commit: string;
    sessionId: string;
  };
  const expectedPath = path.join(projectsDir, "api");
  assert.equal(out.path, expectedPath);
  assert.match(out.remote, /acme\/api/);
  assert.equal(out.branch, "main");
  assert.match(out.commit, /^[0-9a-f]{40}$/);
  assert.match(out.sessionId, /^ses_/);
  await fs.access(path.join(expectedPath, ".git"));

  const createReq = fake.requests.find((r) => r.method === "POST" && r.url === "/api/session");
  assert.ok(createReq, "create request recorded");
  assert.deepEqual(JSON.parse(createReq.body), {
    location: { directory: expectedPath },
    agent: "build",
    model: { providerID: "acme", id: "big-model" },
  });
  const promptReq = fake.requests.find(
    (r) => r.method === "POST" && r.url === `/api/session/${out.sessionId}/prompt`,
  );
  assert.ok(promptReq, "prompt request recorded");
  assert.deepEqual(JSON.parse(promptReq.body), { text: "Review" });
});

test("refusals happen before any clone or session request", async () => {
  const taken = path.join(projectsDir, "taken");
  await fs.mkdir(taken, { recursive: true });
  await fs.writeFile(path.join(taken, "keep.txt"), "keep\n");
  fake.requests.length = 0;
  const existing = await callRaw(clientGood, "project_start", {
    repo: "acme/api",
    name: "taken",
    prompt: "Review",
  });
  assert.equal(existing.isError, true);
  assert.match(resultText(existing), /already exists/);
  assert.equal(fake.requests.length, 0);
  assert.equal(await fs.readFile(path.join(taken, "keep.txt"), "utf8"), "keep\n");
  await assert.rejects(() => fs.access(path.join(taken, ".git")));

  const jobsBefore = (await callJson(clientGood, "job_list", {})) as { jobs: unknown[] };
  const ghBefore = await ghCalls(ghGood);
  const outside = await callRaw(clientGood, "org_audit", {
    owner: "acme",
    dest: "/etc",
    prompt: "Audit",
  });
  assert.equal(outside.isError, true);
  assert.match(resultText(outside), /outside PROJECTS_DIR/);
  assert.equal(fake.requests.length, 0);
  assert.equal(await ghCalls(ghGood), ghBefore);
  assert.equal(((await callJson(clientGood, "job_list", {})) as { jobs: unknown[] }).jobs.length, jobsBefore.jobs.length);

  const owner = await callRaw(clientGood, "org_audit", {
    owner: "other",
    dest: "other-audit",
    prompt: "Audit",
  });
  assert.equal(owner.isError, true);
  assert.match(resultText(owner), /ALLOWED_OWNERS/);
  assert.equal(fake.requests.length, 0);
  assert.equal(await ghCalls(ghGood), ghBefore);
  assert.equal(((await callJson(clientGood, "job_list", {})) as { jobs: unknown[] }).jobs.length, jobsBefore.jobs.length);

  const ownerStart = await callRaw(clientGood, "project_start", {
    repo: "other/app",
    prompt: "Review",
  });
  assert.equal(ownerStart.isError, true);
  assert.match(resultText(ownerStart), /ALLOWED_OWNERS/);
  assert.equal(fake.requests.length, 0);
});

test("a session failure after a good clone names the clone path and leaves it in place", async () => {
  const failingFake = await startFakeOpenCode({ password: SECRET_PASSWORD, failCreate: 500 });
  const failingClient = await connect(
    makeConfig({ OPENCODE_URL: failingFake.url }),
  );
  try {
    const clonePath = path.join(projectsDir, "kept");
    const raw = await callRaw(failingClient, "project_start", {
      repo: "acme/web",
      name: "kept",
      prompt: "Review",
    });
    assert.equal(raw.isError, true);
    const text = resultText(raw);
    assert.ok(text.includes(clonePath), text);
    assert.match(text, /500/);
    await fs.access(path.join(clonePath, ".git"));
    await fs.access(path.join(clonePath, "README.md"));

    const started = (await callJson(failingClient, "org_audit", {
      owner: "acme",
      dest: "audit-session-fails",
      prompt: "Audit",
    })) as { job_id: string };
    const status = await waitJob(failingClient, started.job_id);
    assert.equal(status.state, "failed");
    const auditDest = path.join(projectsDir, "audit-session-fails");
    assert.ok(String(status.error).includes(auditDest), status.error);
    await fs.access(path.join(auditDest, "api", ".git"));
  } finally {
    await failingClient.close().catch(() => {});
    await failingFake.close();
  }
});
