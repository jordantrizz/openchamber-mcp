import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
  callTool,
  makeWorktreeFixture,
  OPENCODE_PASSWORD,
  TOKEN,
} from "./helpers/worktree-fixture.js";

test("session_create with worktree validates agent and model against the worktree and forwards lead, title and prompt", async () => {
  const fixture = await makeWorktreeFixture({
    fakeOpenCode: {
      agents: [{ id: "build" }, { id: "hidden-agent", hidden: true }],
      models: [{ providerID: "acme", modelID: "big-model" }],
    },
  });
  try {
    const out = await callTool(fixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
      title: "Fix login",
      agent: "build",
      model: "acme/big-model",
      lead: true,
      prompt: "Inspect the login flow.",
    });
    assert.equal(out.isError, false, out.text);
    const worktreePath = path.join(fixture.worktrees, "fix-login");
    assert.equal(out.json.directory, worktreePath);
    assert.equal(out.json.agent, "build");
    assert.equal(out.json.model, "acme/big-model");
    assert.equal(out.json.lead, true);
    assert.equal(out.json.prompted, true);

    const encoded = encodeURIComponent(worktreePath);
    const agentReq = fixture.fakeOpenCode.requests.find(
      (request) => request.url === `/api/agent?location[directory]=${encoded}`,
    );
    assert.ok(agentReq, "agent list request uses the worktree directory");
    const modelReq = fixture.fakeOpenCode.requests.find(
      (request) => request.url === `/api/model?location[directory]=${encoded}`,
    );
    assert.ok(modelReq, "model list request uses the worktree directory");

    const createReq = fixture.fakeOpenCode.requests.find(
      (request) => request.method === "POST" && request.url === "/api/session",
    );
    assert.ok(createReq);
    const createBody = JSON.parse(createReq.body);
    assert.deepEqual(createBody.location, { directory: worktreePath });
    assert.equal(createBody.title, "Fix login");
    assert.equal(createBody.agent, "build");
    assert.deepEqual(createBody.model, { providerID: "acme", id: "big-model" });
    assert.equal(typeof createBody.metadata.openchamber.lead.at, "number");
    assert.equal(
      fixture.fakeOpenCode.requests.filter((request) => request.url.endsWith("/prompt")).length,
      1,
    );
  } finally {
    await fixture.close();
  }
});

test("session_create with worktree fails clearly on unknown agent or model and leaves the worktree", async () => {
  for (const [args, expected] of [
    [{ agent: "missing" }, /Unknown agent "missing"/],
    [{ model: "acme/missing" }, /Unknown model "acme\/missing"/],
  ] as const) {
    const fixture = await makeWorktreeFixture({
      fakeOpenCode: {
        agents: [{ id: "build" }],
        models: [{ providerID: "acme", modelID: "big-model" }],
      },
    });
    try {
      const out = await callTool(fixture.client, "session_create", {
        directory: "acme-repo",
        worktree: { name: "fix-login" },
        ...(args as Record<string, unknown>),
        prompt: "should not be sent",
      });
      const worktreePath = path.join(fixture.worktrees, "fix-login");
      assert.equal(out.isError, true);
      assert.match(out.text, expected);
      assert.ok(out.text.includes(`Created worktree ${worktreePath}`));
      assert.match(out.text, new RegExp(`branch openchamber/fix-login at ${fixture.repo.head}`));
      assert.match(out.text, /left in place; nothing was deleted/);
      assert.equal(
        fixture.fakeOpenCode.requests.some(
          (request) => request.method === "POST" && request.url === "/api/session",
        ),
        false,
      );
      assert.equal(fixture.fakeOpenCode.requests.some((request) => request.url.endsWith("/prompt")), false);
      assert.equal(fixture.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
    } finally {
      await fixture.close();
    }
  }
});

test("session_create with worktree reports session create, location mismatch and prompt failures without deleting", async () => {
  const createFails = await makeWorktreeFixture({ fakeOpenCode: { failCreate: 500 } });
  try {
    const out = await callTool(createFails.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login", branch: "feat/fix-login" },
      prompt: "never sent",
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /Created worktree .*\/fix-login on branch feat\/fix-login at /);
    assert.match(out.text, /fake create failure/);
    assert.match(out.text, /left in place; nothing was deleted/);
    assert.equal(createFails.fakeOpenCode.requests.some((request) => request.url.endsWith("/prompt")), false);
    assert.equal(createFails.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await createFails.close();
  }

  const wrongLocation = await makeWorktreeFixture({ fakeOpenCode: { sessionDirectory: "/tmp/elsewhere" } });
  try {
    const out = await callTool(wrongLocation.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
      prompt: "never sent",
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /instead of the worktree/);
    assert.match(out.text, /left in place; nothing was deleted/);
    assert.equal(wrongLocation.fakeOpenCode.requests.some((request) => request.url.endsWith("/prompt")), false);
    assert.equal(wrongLocation.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await wrongLocation.close();
  }

  const promptFails = await makeWorktreeFixture({ fakeOpenCode: { failPrompt: 500 } });
  try {
    const out = await callTool(promptFails.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login", branch: "feat/fix-login" },
      prompt: "will fail",
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /Created worktree .*\/fix-login on branch feat\/fix-login at /);
    assert.match(out.text, /sending the first prompt failed: .*fake prompt failure/);
    assert.match(out.text, /worktree and session ses_\w+ were left in place; nothing was deleted/);
    assert.equal(promptFails.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await promptFails.close();
  }
});

test("session_create with worktree reports OpenChamber errors, scrubs tokens, and keeps registration non-blocking", async () => {
  const branchFails = await makeWorktreeFixture({
    worktreeRepo: {
      createError: { status: 400, body: { error: "Branch already exists: feat/x", code: "branch_exists" } },
    },
  });
  try {
    const out = await callTool(branchFails.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login", branch: "feat/x" },
    });
    assert.equal(out.isError, true);
    assert.equal(out.text, "Branch already exists: feat/x");
    assert.equal(branchFails.fakeOpenCode.requests.length, 0);
    assert.equal(branchFails.fakeOpenChamber.requests.some((request) => request.method === "DELETE"), false);
  } finally {
    await branchFails.close();
  }

  const unauthorized = await makeWorktreeFixture({ env: { OPENCHAMBER_TOKEN: "wrong-client-token" } });
  try {
    const out = await callTool(unauthorized.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /OpenChamber validate worktree failed/);
    assert.equal(out.text.includes("wrong-client-token"), false);
    assert.equal(out.text.includes(TOKEN), false);
    assert.equal(unauthorized.fakeOpenCode.requests.length, 0);
  } finally {
    await unauthorized.close();
  }

  const trust = await makeWorktreeFixture({ fakeOpenChamber: { trustRequired: true } });
  try {
    const out = await callTool(trust.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
      prompt: "still runs",
    });
    assert.equal(out.isError, false, out.text);
    assert.equal(out.json.prompted, true);
    assert.equal(out.json.openchamber.status, "trust_required");
    assert.equal(
      trust.fakeOpenCode.requests.filter((request) => request.url.endsWith("/prompt")).length,
      1,
    );
  } finally {
    await trust.close();
  }
});

test("session_create with worktree retries without taskTitle when OpenChamber rejects that field", async () => {
  const fixture = await makeWorktreeFixture({ worktreeRepo: { rejectTaskTitle: true } });
  try {
    const out = await callTool(fixture.client, "session_create", {
      directory: "acme-repo",
      worktree: { name: "fix-login" },
      title: "Fix login",
    });
    assert.equal(out.isError, false, out.text);
    assert.equal(out.json.title, "Fix login");
    const createCalls = fixture.fakeOpenChamber.requests.filter(
      (request) =>
        request.method === "POST" &&
        request.url === `/api/git/worktrees?directory=${encodeURIComponent(fixture.repo.path)}`,
    );
    assert.equal(createCalls.length, 2);
    assert.equal(JSON.parse(createCalls[0].body).taskTitle, "Fix login");
    assert.equal("taskTitle" in JSON.parse(createCalls[1].body), false);
  } finally {
    await fixture.close();
  }
});

test("caller-supplied worktree paths outside PROJECTS_DIR remain refused as directory input", async () => {
  const fixture = await makeWorktreeFixture();
  try {
    const worktreePath = path.join(fixture.worktrees, "some-worktree");
    const out = await callTool(fixture.client, "session_create", {
      directory: worktreePath,
      worktree: { name: "fix-login" },
    });
    assert.equal(out.isError, true);
    assert.match(out.text, /outside PROJECTS_DIR/);
    assert.equal(fixture.fakeOpenChamber.requests.length, 0);
    assert.equal(fixture.fakeOpenCode.requests.length, 0);
  } finally {
    await fixture.close();
  }
});
