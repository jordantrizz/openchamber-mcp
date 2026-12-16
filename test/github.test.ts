import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { loadConfig } from "../src/config.js";
import { listOwnerRepos, type OwnerRepo } from "../src/github.js";
import {
  makeFakeGh,
  startFakeGitHubApi,
  type FakeGitHubApi,
} from "./helpers/fake-gh.js";

const TOKEN = "gh-secret-token-value";
const repos: OwnerRepo[] = [
  { name: "api", isFork: false, isArchived: false },
  { name: "forked", isFork: true, isArchived: false },
  { name: "old", isFork: false, isArchived: true },
];

let tempRoot: string;
let fakeApi: FakeGitHubApi;

before(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-gh-"));
  fakeApi = await startFakeGitHubApi(
    Array.from({ length: 150 }, (_, index) => ({
      name: `repo-${String(index).padStart(3, "0")}`,
      isFork: index % 2 === 0,
      isArchived: index % 3 === 0,
    })),
  );
});

after(async () => {
  await fakeApi.close();
  await fs.rm(tempRoot, { recursive: true, force: true });
});

test("gh path maps fields, passes limit and logs argv", async () => {
  const dir = path.join(tempRoot, "gh-ok");
  const ghPath = await makeFakeGh(dir, repos);
  const config = loadConfig({ GH_BIN: ghPath, GH_TOKEN: TOKEN });
  const result = await listOwnerRepos("acme", { limit: 2 }, config);
  assert.deepEqual(result, repos.slice(0, 2));
  const calls = await fs.readFile(path.join(dir, "calls.log"), "utf8");
  assert.match(calls, /repo list acme --json name,isFork,isArchived --limit 2/);
  assert.equal(calls.includes(TOKEN), false);
  const envLog = await fs.readFile(path.join(dir, "env.log"), "utf8");
  assert.match(envLog, /GH_TOKEN=set/);
  assert.equal(envLog.includes(TOKEN), false);
});

test("gh failure throws with the first stderr line", async () => {
  const dir = path.join(tempRoot, "gh-fail");
  const ghPath = await makeFakeGh(dir, repos, {
    failWith: "HTTP 403: forbidden\nmore detail",
  });
  const config = loadConfig({ GH_BIN: ghPath });
  await assert.rejects(
    () => listOwnerRepos("acme", { limit: 10 }, config),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, "gh repo list failed: HTTP 403: forbidden");
      assert.equal(err.message.includes("more detail"), false);
      return true;
    },
  );
});

test("missing gh falls back to REST and paginates", async () => {
  const config = loadConfig({
    GH_BIN: path.join(tempRoot, "does-not-exist", "gh"),
    GITHUB_API_URL: fakeApi.url,
    GH_TOKEN: TOKEN,
  });
  const result = await listOwnerRepos("acme", { limit: 200 }, config);
  assert.equal(result.length, 150);
  assert.deepEqual(result[0], { name: "repo-000", isFork: true, isArchived: true });
  assert.deepEqual(result[1], { name: "repo-001", isFork: false, isArchived: false });
  assert.deepEqual(result[149], { name: "repo-149", isFork: false, isArchived: false });
  const pages = fakeApi.requests.filter((req) => req.url.includes("page="));
  assert.ok(pages.length >= 2, "should fetch two pages");
  assert.ok(fakeApi.requests.every((req) => req.authorization), "token sent as bearer");
});

test("REST fallback honors limit", async () => {
  const config = loadConfig({
    GH_BIN: "/nonexistent/gh",
    GITHUB_API_URL: fakeApi.url,
  });
  const result = await listOwnerRepos("acme", { limit: 120 }, config);
  assert.equal(result.length, 120);
});

test("REST fallback error never includes the token", async () => {
  const config = loadConfig({
    GH_BIN: "/nonexistent/gh",
    GITHUB_API_URL: "http://127.0.0.1:1",
    GH_TOKEN: TOKEN,
  });
  await assert.rejects(
    () => listOwnerRepos("acme", { limit: 10 }, config),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message.includes(TOKEN), false);
      return true;
    },
  );
});
