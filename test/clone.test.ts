import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { cloneRepo } from "../src/clone.js";
import { loadConfig } from "../src/config.js";
import { GitError, stripCredentials } from "../src/git.js";
import { PathError } from "../src/paths.js";
import { parseRepo } from "../src/repo-spec.js";
import { makeBareRepo, makeRemotes } from "./helpers/git-fixtures.js";

const execFileAsync = promisify(execFile);
let base: string;
let remotes: { root: string; baseUrl: string };
let config: ReturnType<typeof loadConfig>;

before(async () => {
  remotes = await makeRemotes();
  await makeBareRepo(remotes.root, "acme", "app", { branches: ["dev"] });
  base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-clone-"));
  config = loadConfig({ GIT_BASE_URL: remotes.baseUrl });
});

after(async () => {
  await fs.rm(base, { recursive: true, force: true });
  await fs.rm(remotes.root, { recursive: true, force: true });
});

test("cloneRepo clones the default branch and reports path, remote, branch and commit", async () => {
  const spec = parseRepo("acme/app", config);
  const target = path.join(base, "app");
  const result = await cloneRepo(spec, target, {}, config);
  assert.equal(result.path, target);
  assert.equal(result.branch, "main");
  assert.match(result.commit, /^[0-9a-f]{40}$/);
  assert.equal(result.remote, stripCredentials(spec.displayUrl));
  await fs.access(path.join(target, ".git"));
});

test("cloneRepo checks out a requested branch", async () => {
  const spec = parseRepo("acme/app", config);
  const target = path.join(base, "dev-app");
  const result = await cloneRepo(spec, target, { branch: "dev" }, config);
  assert.equal(result.branch, "dev");
});

test("cloneRepo honors depth 1", async () => {
  const spec = parseRepo("acme/app", config);
  const target = path.join(base, "shallow-app");
  await cloneRepo(spec, target, { depth: 1 }, config);
  const { stdout } = await execFileAsync("git", ["rev-list", "--count", "HEAD"], { cwd: target });
  assert.equal(stdout.trim(), "1");
});

test("cloneRepo refuses an existing folder and leaves it unchanged", async () => {
  const spec = parseRepo("acme/app", config);
  const target = path.join(base, "existing");
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, "keep.txt"), "keep me");
  await assert.rejects(() => cloneRepo(spec, target, {}, config), (err: unknown) => {
    assert.ok(err instanceof PathError);
    assert.match(err.message, /already exists/);
    return true;
  });
  assert.equal(await fs.readFile(path.join(target, "keep.txt"), "utf8"), "keep me");
});

test("cloneRepo reports GitError for a missing remote and leaves no target folder", async () => {
  const spec = parseRepo("acme/missing", config);
  const target = path.join(base, "missing");
  await assert.rejects(() => cloneRepo(spec, target, {}, config), GitError);
  await assert.rejects(() => fs.access(target));
});

test("stripCredentials removes user and password from URLs", () => {
  assert.equal(stripCredentials("https://x:y@host/a"), "https://host/a");
  assert.equal(stripCredentials("https://host/a"), "https://host/a");
  assert.equal(
    stripCredentials("fatal: unable to access 'https://x:y@host/a'"),
    "fatal: unable to access 'https://host/a'",
  );
});
