import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { cloneRepo } from "../src/clone.js";
import { loadConfig } from "../src/config.js";
import type { OwnerRepo } from "../src/github.js";
import { orgClone, type CloneFn } from "../src/org-clone.js";
import { makeFakeGh } from "./helpers/fake-gh.js";
import { makeBareRepo, makeRemotes } from "./helpers/git-fixtures.js";

const fixtures: OwnerRepo[] = [
  { name: "api", isFork: false, isArchived: false },
  { name: "web", isFork: false, isArchived: false },
  { name: "old", isFork: false, isArchived: true },
  { name: "forked", isFork: true, isArchived: false },
  { name: "app-cli", isFork: false, isArchived: false },
  { name: "ghost", isFork: false, isArchived: false },
];

let remotes: { root: string; baseUrl: string };
let projectsDir: string;
let scenarioRoot: string;

before(async () => {
  remotes = await makeRemotes();
  for (const name of ["api", "web", "old", "forked", "app-cli"]) {
    await makeBareRepo(remotes.root, "acme", name);
  }
  projectsDir = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-org-projects-"));
  scenarioRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-org-gh-"));
});

after(async () => {
  await fs.rm(projectsDir, { recursive: true, force: true });
  await fs.rm(scenarioRoot, { recursive: true, force: true });
  await fs.rm(remotes.root, { recursive: true, force: true });
});

async function scenario(name: string): Promise<{ ghDir: string; config: ReturnType<typeof loadConfig> }> {
  const ghDir = path.join(scenarioRoot, name);
  const ghPath = await makeFakeGh(ghDir, fixtures);
  const config = loadConfig({
    PROJECTS_DIR: projectsDir,
    GIT_BASE_URL: remotes.baseUrl,
    GH_BIN: ghPath,
  });
  return { ghDir, config };
}

async function calls(ghDir: string): Promise<string> {
  try {
    return await fs.readFile(path.join(ghDir, "calls.log"), "utf8");
  } catch {
    return "";
  }
}

test("default orgClone clones non-fork non-archived repos and reports failures", async () => {
  const { config } = await scenario("default");
  const updates: Array<Record<string, unknown>> = [];
  const result = await orgClone(
    { owner: "acme", dest: "default-audit" },
    config,
    (progress) => updates.push({ ...progress }),
  );
  assert.equal(result.dest, path.join(projectsDir, "default-audit"));
  assert.deepEqual(result.cloned.map((item) => item.repo), ["api", "app-cli", "web"]);
  for (const item of result.cloned) {
    assert.equal(item.path, path.join(result.dest, item.repo));
    assert.match(item.commit, /^[0-9a-f]{40}$/);
    await fs.access(path.join(item.path, ".git"));
  }
  const all = [
    ...result.cloned.map((item) => item.repo),
    ...result.skipped.map((item) => item.repo),
    ...result.failed.map((item) => item.repo),
  ];
  assert.deepEqual(result.failed.map((item) => item.repo), ["ghost"]);
  const failedGhost = result.failed.find((item) => item.repo === "ghost");
  assert.ok(failedGhost && failedGhost.error.length > 0);
  assert.deepEqual(result.skipped, []);
  assert.equal(all.includes("old"), false);
  assert.equal(all.includes("forked"), false);
  assert.equal(updates.at(-1)?.total, 4);
  assert.equal(updates.at(-1)?.done, 4);
});

test("includeForks and includeArchived add the forked and old repos", async () => {
  const { config } = await scenario("all");
  const result = await orgClone(
    { owner: "acme", dest: "all-audit", includeForks: true, includeArchived: true },
    config,
    () => {},
  );
  assert.deepEqual(result.cloned.map((item) => item.repo), [
    "api",
    "app-cli",
    "forked",
    "old",
    "web",
  ]);
  assert.deepEqual(result.failed.map((item) => item.repo), ["ghost"]);
});

test("match glob filters cloned repos", async () => {
  const { config } = await scenario("match");
  const result = await orgClone(
    { owner: "acme", dest: "match-audit", match: "app-*" },
    config,
    () => {},
  );
  assert.deepEqual(result.cloned.map((item) => item.repo), ["app-cli"]);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.skipped, []);
});

test("limit is passed as --limit to gh", async () => {
  const { ghDir, config } = await scenario("limit");
  const result = await orgClone({ owner: "acme", dest: "limit-audit", limit: 2 }, config, () => {});
  assert.deepEqual(result.cloned.map((item) => item.repo), ["api", "web"]);
  assert.deepEqual(result.failed, []);
  const log = await calls(ghDir);
  assert.match(log, /repo list acme --json name,isFork,isArchived --limit 2/);
});

test("an existing destination folder is skipped and left untouched", async () => {
  const { config } = await scenario("existing");
  const existing = path.join(projectsDir, "existing-audit", "web");
  await fs.mkdir(existing, { recursive: true });
  await fs.writeFile(path.join(existing, "keep.txt"), "keep me");
  const result = await orgClone({ owner: "acme", dest: "existing-audit" }, config, () => {});
  assert.deepEqual(result.skipped, [{ repo: "web", reason: "exists" }]);
  assert.deepEqual(result.cloned.map((item) => item.repo), ["api", "app-cli"]);
  assert.deepEqual(result.failed.map((item) => item.repo), ["ghost"]);
  assert.equal(await fs.readFile(path.join(existing, "keep.txt"), "utf8"), "keep me");
  await assert.rejects(() => fs.access(path.join(existing, ".git")));
});

test("dest outside PROJECTS_DIR and disallowed owners are refused before listing", async () => {
  const { ghDir, config } = await scenario("refuse-dest");
  await assert.rejects(
    () => orgClone({ owner: "acme", dest: "/etc" }, config, () => {}),
    /outside PROJECTS_DIR/,
  );
  assert.equal(await calls(ghDir), "");

  const ownerScenario = await scenario("refuse-owner");
  const restricted = loadConfig({
    PROJECTS_DIR: projectsDir,
    GIT_BASE_URL: remotes.baseUrl,
    GH_BIN: ownerScenario.config.ghBin,
    ALLOWED_OWNERS: "other",
  });
  await assert.rejects(
    () => orgClone({ owner: "acme", dest: "owner-audit" }, restricted, () => {}),
    /ALLOWED_OWNERS/,
  );
  assert.equal(await calls(ownerScenario.ghDir), "");
  await assert.rejects(() => fs.access(path.join(projectsDir, "owner-audit")));
});

test("clone concurrency stays at or below three", async () => {
  const { config } = await scenario("concurrency");
  let inFlight = 0;
  let maxInFlight = 0;
  const clone: CloneFn = async (spec, target, opts, cfg) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return await cloneRepo(spec, target, opts, cfg);
    } finally {
      inFlight -= 1;
    }
  };
  const result = await orgClone(
    { owner: "acme", dest: "concurrency-audit", includeForks: true, includeArchived: true },
    config,
    () => {},
    { clone },
  );
  assert.equal(maxInFlight, 3);
  assert.deepEqual(result.cloned.map((item) => item.repo), [
    "api",
    "app-cli",
    "forked",
    "old",
    "web",
  ]);
});
