import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { loadConfig } from "../src/config.js";
import {
  createWorktree,
  listWorktrees,
  OpenChamberError,
  previewWorktreeCreate,
  validateWorktreeCreate,
} from "../src/openchamber.js";
import { startFakeOpenChamber } from "./helpers/fake-openchamber.js";
import { makeLinkedWorktree, makeWorkingRepo } from "./helpers/git-fixtures.js";
import {
  callTool,
  makeWorktreeFixture,
  OPENCODE_PASSWORD,
  sessionCreateRequests,
  TOKEN,
} from "./helpers/worktree-fixture.js";

const execFileAsync = promisify(execFile);

test("fake OpenChamber records authenticated worktree validate, preview and create calls", async () => {
  const fake = await startFakeOpenChamber({ token: TOKEN });
  const directory = "/tmp/acme-repo";
  fake.addWorktreeRepo(directory, { head: "b".repeat(40), root: "/tmp/acme-worktrees" });
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  try {
    const validate = await fetch(`${fake.url}/api/git/worktrees/validate?directory=${encodeURIComponent(directory)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "new", worktreeName: "fix-login", branchName: "feat/fix-login" }),
    });
    assert.equal(validate.status, 200);
    assert.deepEqual(await validate.json(), {
      ok: true,
      errors: [],
      resolved: { mode: "new", localBranch: "feat/fix-login" },
    });

    const preview = await fetch(`${fake.url}/api/git/worktrees/preview?directory=${encodeURIComponent(directory)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "new", worktreeName: "fix-login" }),
    });
    assert.deepEqual(await preview.json(), {
      name: "fix-login",
      branch: "openchamber/fix-login",
      path: "/tmp/acme-worktrees/fix-login",
    });

    const created = await fetch(`${fake.url}/api/git/worktrees?directory=${encodeURIComponent(directory)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "new", worktreeName: "fix-login", taskTitle: "Fix login" }),
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { path: string; branch: string; head: string };
    assert.equal(createdBody.path, "/tmp/acme-worktrees/fix-login");
    assert.equal(createdBody.branch, "openchamber/fix-login");
    assert.equal(createdBody.head, "b".repeat(40));

    const listed = await fetch(`${fake.url}/api/git/worktrees?directory=${encodeURIComponent(directory)}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const rows = (await listed.json()) as Array<{ path: string; title?: string }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].path, "/tmp/acme-worktrees/fix-login");
    assert.equal(rows[0].title, "Fix login");
    assert.ok(fake.requests.some((req) => req.authorized));
  } finally {
    await fake.close();
  }
});

test("fake OpenChamber reports validation errors, name collisions and auth failures", async () => {
  const fake = await startFakeOpenChamber({ token: TOKEN });
  const directory = "/tmp/acme-repo";
  fake.addWorktreeRepo(directory, {
    collision: true,
    existingBranches: ["feat/existing"],
  });
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  try {
    const noAuth = await fetch(`${fake.url}/api/git/worktrees?directory=${encodeURIComponent(directory)}`);
    assert.equal(noAuth.status, 401);

    const validate = await fetch(`${fake.url}/api/git/worktrees/validate?directory=${encodeURIComponent(directory)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "new", worktreeName: "fix-login", branchName: "feat/existing" }),
    });
    const validateBody = (await validate.json()) as {
      ok: boolean;
      errors: Array<{ code: string; message: string }>;
    };
    assert.equal(validateBody.ok, false);
    assert.equal(validateBody.errors[0].code, "branch_exists");

    const preview = await fetch(`${fake.url}/api/git/worktrees/preview?directory=${encodeURIComponent(directory)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "new", worktreeName: "fix-login" }),
    });
    const previewBody = (await preview.json()) as { name: string };
    assert.equal(previewBody.name, "fix-login-abc123");
  } finally {
    await fake.close();
  }
});

test("local git helpers create a working repo with a dirty tree and a linked worktree outside PROJECTS_DIR", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-wt-fixtures-"));
  const projects = path.join(root, "projects");
  const worktrees = path.join(root, "worktrees");
  await fs.mkdir(projects);
  try {
    const repo = await makeWorkingRepo(projects, "acme-repo", {
      branches: ["feature-x"],
      dirty: { staged: "staged\n", unstaged: "dirty\n", untracked: "untracked\n" },
    });
    assert.equal(repo.branch, "main");
    assert.match(repo.head, /^[0-9a-f]{40}$/);
    assert.equal(await fs.readFile(path.join(repo.path, "README.md"), "utf8"), "dirty\n");
    assert.equal(await fs.readFile(path.join(repo.path, "staged.txt"), "utf8"), "staged\n");
    assert.equal(await fs.readFile(path.join(repo.path, "untracked.txt"), "utf8"), "untracked\n");

    const linked = await makeLinkedWorktree(repo.path, worktrees, "fix-login");
    assert.equal(linked.path, path.join(worktrees, "fix-login"));
    assert.equal(linked.branch, "openchamber/fix-login");
    assert.equal(linked.head, repo.head);
    assert.equal(await fs.readFile(path.join(linked.path, "README.md"), "utf8"), "# acme-repo\n");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("OpenChamber worktree client uses the API contract and never leaks the token", async () => {
  const fake = await startFakeOpenChamber({ token: TOKEN });
  const directory = "/tmp/acme-repo";
  const head = "c".repeat(40);
  fake.addWorktreeRepo(directory, { head, root: "/tmp/acme-worktrees" });
  const config = loadConfig({ OPENCHAMBER_URL: fake.url, OPENCHAMBER_TOKEN: TOKEN });
  try {
    const validation = await validateWorktreeCreate(config, directory, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
    });
    assert.deepEqual(validation, {
      ok: true,
      errors: [],
      resolved: { mode: "new", localBranch: "feat/fix-login" },
    });

    const preview = await previewWorktreeCreate(config, directory, {
      mode: "new",
      worktreeName: "fix-login",
    });
    assert.deepEqual(preview, {
      name: "fix-login",
      branch: "openchamber/fix-login",
      path: "/tmp/acme-worktrees/fix-login",
    });

    const created = await createWorktree(config, directory, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
      taskTitle: "Fix login",
    });
    assert.equal(created.head, head);
    assert.equal(created.name, "fix-login");
    assert.equal(created.branch, "feat/fix-login");
    assert.equal(created.path, "/tmp/acme-worktrees/fix-login");

    const rows = await listWorktrees(config, directory);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].path, "/tmp/acme-worktrees/fix-login");
    assert.equal(rows[0].title, "Fix login");

    const recorded = sessionCreateRequests(fake);
    const validateReq = recorded.find((req) => req.url.startsWith("/api/git/worktrees/validate?"));
    assert.ok(validateReq);
    assert.equal(validateReq.method, "POST");
    assert.equal(validateReq.authorized, true);
    assert.equal(validateReq.url, `/api/git/worktrees/validate?directory=${encodeURIComponent(directory)}`);
    assert.deepEqual(validateReq.body, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
    });
    const previewReq = recorded.find((req) => req.url.startsWith("/api/git/worktrees/preview?"));
    assert.deepEqual(previewReq?.body, { mode: "new", worktreeName: "fix-login" });
    const createReq = recorded.find((req) => req.method === "POST" && req.url === `/api/git/worktrees?directory=${encodeURIComponent(directory)}`);
    assert.deepEqual(createReq?.body, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
      taskTitle: "Fix login",
    });

    await assert.rejects(
      () => createWorktree(config, "/tmp/missing-repo", { worktreeName: "x" }),
      (err: unknown) => {
        assert.ok(err instanceof OpenChamberError);
        assert.equal(err.status, 404);
        return true;
      },
    );
    const noConfig = loadConfig({ OPENCHAMBER_URL: "", OPENCHAMBER_TOKEN: "" });
    await assert.rejects(() => listWorktrees(noConfig, directory), /not configured/);
    const timeoutFetch = (async () => {
      throw Object.assign(new Error("request timed out"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    await assert.rejects(
      () =>
        validateWorktreeCreate(
          config,
          directory,
          { mode: "new", worktreeName: "fix-login" },
          timeoutFetch,
        ),
      (err: unknown) => {
        assert.ok(err instanceof OpenChamberError);
        assert.match(err.message, /request timed out/);
        return true;
      },
    );
    assert.equal(JSON.stringify(validation).includes(TOKEN), false);
  } finally {
    await fake.close();
  }

  const leakFake = await startFakeOpenChamber({ token: TOKEN });
  const leakDirectory = "/tmp/acme-repo";
  leakFake.addWorktreeRepo(leakDirectory, {
    createError: { status: 400, body: { error: `bad ${TOKEN}`, code: "branch_exists" } },
  });
  try {
    const leakConfig = loadConfig({ OPENCHAMBER_URL: leakFake.url, OPENCHAMBER_TOKEN: TOKEN });
    await assert.rejects(
      () => createWorktree(leakConfig, leakDirectory, { worktreeName: "x" }),
      (err: unknown) => {
        assert.ok(err instanceof OpenChamberError);
        assert.equal(err.status, 400);
        assert.equal(err.code, "branch_exists");
        assert.match(err.message, /bad \*\*\*/);
        assert.equal(err.message.includes(TOKEN), false);
        return true;
      },
    );
  } finally {
    await leakFake.close();
  }
});

test("session_create with worktree creates via OpenChamber, starts the session in the worktree, and leaves dirty work behind", async () => {
  const fixture = await makeWorktreeFixture({ dirty: true });
  try {
    const out = await callTool(fixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login", branch: "feat/fix-login" },
      title: "Fix login",
      prompt: "Inspect the login flow.",
    });
    assert.equal(out.isError, false, out.text);
    const worktreePath = path.join(fixture.worktrees, "fix-login");
    assert.match(out.json.sessionId, /^ses_/);
    assert.equal(out.json.directory, worktreePath);
    assert.deepEqual(out.json.worktree, {
      path: worktreePath,
      branch: "feat/fix-login",
      baseCommit: fixture.repo.head,
    });
    assert.equal(out.json.title, "Fix login");
    assert.equal(out.json.prompted, true);
    assert.deepEqual(out.json.openchamber, { status: "registered", directory: worktreePath });
    assert.equal(out.text.includes(TOKEN), false);
    assert.equal(out.text.includes(OPENCODE_PASSWORD), false);

    const ocRequests = sessionCreateRequests(fixture.fakeOpenChamber);
    assert.equal(ocRequests.length, 6);
    assert.equal(ocRequests[0].url, `/api/git/worktrees/validate?directory=${encodeURIComponent(fixture.repo.path)}`);
    assert.equal(ocRequests[0].authorized, true);
    assert.deepEqual(ocRequests[0].body, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
    });
    assert.equal(ocRequests[1].method, "GET");
    assert.equal(ocRequests[1].url, `/api/git/worktrees?directory=${encodeURIComponent(fixture.repo.path)}`);
    assert.equal(ocRequests[2].url, `/api/git/worktrees/preview?directory=${encodeURIComponent(fixture.repo.path)}`);
    assert.deepEqual(ocRequests[2].body, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
    });
    assert.equal(ocRequests[3].url, `/api/git/worktrees?directory=${encodeURIComponent(fixture.repo.path)}`);
    assert.deepEqual(ocRequests[3].body, {
      mode: "new",
      worktreeName: "fix-login",
      branchName: "feat/fix-login",
      taskTitle: "Fix login",
    });
    assert.equal(ocRequests[4].method, "GET");
    assert.equal(ocRequests[4].url, `/api/git/worktrees?directory=${encodeURIComponent(fixture.repo.path)}`);
    assert.equal(ocRequests[5].url, "/api/projects/session-directory");
    assert.deepEqual(ocRequests[5].body, {
      sessionId: out.json.sessionId,
      directory: worktreePath,
    });

    const createReq = fixture.fakeOpenCode.requests.find(
      (request) => request.method === "POST" && request.url === "/api/session",
    );
    assert.ok(createReq);
    assert.deepEqual(JSON.parse(createReq.body), {
      location: { directory: worktreePath },
      title: "Fix login",
    });
    const promptReq = fixture.fakeOpenCode.requests.find(
      (request) => request.method === "POST" && request.url.endsWith("/prompt"),
    );
    assert.ok(promptReq);
    assert.deepEqual(JSON.parse(promptReq.body), { text: "Inspect the login flow." });
    assert.ok(fixture.fakeOpenCode.requests.indexOf(createReq) < fixture.fakeOpenCode.requests.indexOf(promptReq));
    assert.equal(
      fixture.fakeOpenCode.requests.filter((request) => request.url.endsWith("/prompt")).length,
      1,
    );

    assert.equal(await fs.readFile(path.join(fixture.repo.path, "README.md"), "utf8"), "dirty\n");
    assert.equal(await fs.readFile(path.join(fixture.repo.path, "staged.txt"), "utf8"), "staged\n");
    assert.equal(await fs.readFile(path.join(fixture.repo.path, "untracked.txt"), "utf8"), "untracked\n");
    await assert.rejects(() => fs.access(worktreePath));
    assert.equal(fixture.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await fixture.close();
  }
});

test("session_create with worktree requires OpenChamber configuration and makes no service calls", async () => {
  const fixture = await makeWorktreeFixture({ env: { OPENCHAMBER_URL: "" } });
  try {
    const out = await callTool(fixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
    });
    assert.equal(out.isError, true);
    assert.equal(out.text, "Refused: worktree creation requires OPENCHAMBER_URL and OPENCHAMBER_TOKEN; nothing was created");
    assert.equal(fixture.fakeOpenChamber.requests.length, 0);
    assert.equal(fixture.fakeOpenCode.requests.length, 0);
  } finally {
    await fixture.close();
  }
});

test("session_create with worktree validates the repo, name and branch before any HTTP call", async () => {
  const fixture = await makeWorktreeFixture();
  try {
    await fs.mkdir(path.join(fixture.projects, "plain-folder"));
    const notRepo = await callTool(fixture.client, "session_create", {
      directory: "plain-folder",
      worktree: { name: "fix-login" },
    });
    assert.equal(notRepo.isError, true);
    assert.match(notRepo.text, /is not a git repository inside PROJECTS_DIR/);

    const emptyRepo = path.join(fixture.projects, "empty-repo");
    await fs.mkdir(emptyRepo);
    await execFileAsync("git", ["init", "-b", "main"], {
      cwd: emptyRepo,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    const empty = await callTool(fixture.client, "session_create", {
      directory: "empty-repo",
      worktree: { name: "fix-login" },
    });
    assert.equal(empty.isError, true);
    assert.match(empty.text, /repository has no commits; nothing was created/);

    const invalidName = await callTool(fixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "../escape" },
    });
    assert.equal(invalidName.isError, true);
    assert.match(invalidName.text, /is not a safe folder name/);

    const invalidBranch = await callTool(fixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login", branch: "bad branch" },
    });
    assert.equal(invalidBranch.isError, true);
    assert.match(invalidBranch.text, /is not a valid branch name/);

    assert.equal(fixture.fakeOpenChamber.requests.length, 0);
    assert.equal(fixture.fakeOpenCode.requests.length, 0);
  } finally {
    await fixture.close();
  }
});

test("session_create with worktree refuses an existing name or branch before creating", async () => {
  const collisionFixture = await makeWorktreeFixture({ worktreeRepo: { collision: true } });
  try {
    const out = await callTool(collisionFixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /Worktree name already exists: fix-login/);
    const requests = sessionCreateRequests(collisionFixture.fakeOpenChamber);
    assert.equal(requests.length, 3);
    assert.ok(requests[0].url.startsWith("/api/git/worktrees/validate?"));
    assert.equal(requests[1].method, "GET");
    assert.ok(requests[1].url.startsWith("/api/git/worktrees?"));
    assert.ok(requests[2].url.startsWith("/api/git/worktrees/preview?"));
    assert.equal(collisionFixture.fakeOpenCode.requests.length, 0);
  } finally {
    await collisionFixture.close();
  }

  const branchFixture = await makeWorktreeFixture({
    worktreeRepo: { existingBranches: ["feat/existing"] },
  });
  try {
    const out = await callTool(branchFixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login", branch: "feat/existing" },
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /Branch already exists: feat\/existing/);
    const requests = sessionCreateRequests(branchFixture.fakeOpenChamber);
    assert.equal(requests.length, 1);
    assert.ok(requests[0].url.startsWith("/api/git/worktrees/validate?"));
    assert.equal(branchFixture.fakeOpenCode.requests.length, 0);
  } finally {
    await branchFixture.close();
  }

  for (const [code, message] of [
    ["branch_in_use", "Branch is already checked out in /tmp/other-worktree"],
    ["start_ref_not_found", "Start ref not found: HEAD"],
  ]) {
    const fixture = await makeWorktreeFixture({
      worktreeRepo: { validateErrors: [{ code, message }] },
    });
    try {
      const out = await callTool(fixture.client, "session_create", {
        directory: "acme-repo",
        worktree: { name: "fix-login" },
      });
      assert.equal(out.isError, true);
      assert.equal(out.text, message);
      assert.equal(sessionCreateRequests(fixture.fakeOpenChamber).length, 1);
      assert.equal(fixture.fakeOpenCode.requests.length, 0);
    } finally {
      await fixture.close();
    }
  }
});

test("session_create with worktree refuses a path the server does not list and reports list failures without deleting", async () => {
  const unlisted = await makeWorktreeFixture({ worktreeRepo: { omitCreatedFromList: true } });
  try {
    const out = await callTool(unlisted.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
    });
    const worktreePath = path.join(unlisted.worktrees, "fix-login");
    assert.equal(out.isError, true);
    assert.match(out.text, new RegExp(`Created worktree ${worktreePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(out.text, new RegExp(`branch openchamber/fix-login at ${unlisted.repo.head}`));
    assert.match(out.text, /was not reported by the server/);
    assert.match(out.text, /left in place; nothing was deleted/);
    assert.equal(unlisted.fakeOpenCode.requests.some((request) => request.url === "/api/session"), false);
    assert.equal(unlisted.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await unlisted.close();
  }

  const listFails = await makeWorktreeFixture({
    worktreeRepo: {
      listError: { status: 500, body: { error: "list failed" } },
      listErrorOnCall: 2,
    },
  });
  try {
    const out = await callTool(listFails.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /Created worktree .*\/fix-login on branch openchamber\/fix-login at /);
    assert.match(out.text, /verifying the worktree list failed/);
    assert.match(out.text, /left in place; nothing was deleted/);
    assert.equal(listFails.fakeOpenCode.requests.length, 0);
    assert.equal(listFails.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await listFails.close();
  }
});
