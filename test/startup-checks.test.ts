import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { redactUrl } from "../src/health.js";
import { runStartupChecks, type StartupCheckResult } from "../src/startup-checks.js";
import { makeFakeGh } from "./helpers/fake-gh.js";
import { startFakeOpenChamber } from "./helpers/fake-openchamber.js";
import { startFakeOpenCode } from "./helpers/fake-opencode.js";

const OC_PASSWORD = "oc-secret-password-xyz";
const GH_SECRET = "gh-secret-token-xyz";
const OCB_TOKEN = "ocb-secret-token-xyz";
const HTTP_TOKEN = "http-secret-token-xyz";

async function closedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function byId(results: StartupCheckResult[], id: string): StartupCheckResult {
  const found = results.find((item) => item.id === id);
  assert.ok(found, `missing check ${id}`);
  return found;
}

function assertNoSecret(output: string, secrets: string[]): void {
  for (const secret of secrets) {
    assert.equal(output.includes(secret), false, `secret value leaked: ${secret.slice(0, 4)}...`);
    assert.equal(output.includes(secret.slice(0, 10)), false, "secret prefix leaked");
  }
}

test("startup checks report OK lines, a summary, and no secret values", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-startup-ok-"));
  const fakeOpencode = await startFakeOpenCode({ password: OC_PASSWORD });
  const fakeOpenChamber = await startFakeOpenChamber({ token: OCB_TOKEN });
  const ghPath = await makeFakeGh(path.join(base, "gh"), [], { login: "startup-user" });
  try {
    const config = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: fakeOpencode.url,
      OPENCODE_SERVER_PASSWORD: OC_PASSWORD,
      GH_BIN: ghPath,
      GH_TOKEN: GH_SECRET,
      OPENCHAMBER_URL: fakeOpenChamber.url,
      OPENCHAMBER_TOKEN: OCB_TOKEN,
      ALLOWED_OWNERS: "acme",
      MCP_TRANSPORT: "http",
      MCP_HTTP_TOKEN: HTTP_TOKEN,
    });
    const lines: string[] = [];
    const results = await runStartupChecks(config, {
      timeoutMs: 3000,
      write: (line) => lines.push(line),
    });
    assert.equal(results.length, 6);
    assert.equal(byId(results, "projects").status, "OK");
    assert.equal(byId(results, "opencode").status, "OK");
    assert.equal(byId(results, "github").status, "OK");
    assert.equal(byId(results, "openchamber").status, "OK");
    assert.equal(byId(results, "owners").status, "OK");
    assert.equal(byId(results, "http").status, "OK");

    assert.equal(lines.length, 7);
    assert.equal(lines[6], "startup checks: 6 ok, 0 warn, 0 fail, 0 skip");
    assert.match(lines[0] ?? "", /^startup check: projects OK /);
    assert.match(lines[1] ?? "", /^startup check: opencode OK v2\.5\.1 at /);
    assert.equal(lines[2], "startup check: github OK as startup-user");
    assert.match(lines[3] ?? "", /^startup check: openchamber OK reachable at /);
    assert.match(lines[4] ?? "", /^startup check: owners OK restricted to acme$/);
    assert.equal(lines[5], "startup check: http OK MCP_HTTP_TOKEN is set");

    const output = lines.join("\n");
    assertNoSecret(output, [OC_PASSWORD, GH_SECRET, OCB_TOKEN, HTTP_TOKEN]);
  } finally {
    await fakeOpencode.close();
    await fakeOpenChamber.close();
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("startup checks report connection refused and strip URL credentials", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-startup-refused-"));
  const port = await closedPort();
  const ocPort = await closedPort();
  try {
    const config = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: `http://127.0.0.1:${ocPort}`,
      OPENCHAMBER_URL: `http://user:${OCB_TOKEN}@127.0.0.1:${port}`,
      OPENCHAMBER_TOKEN: OCB_TOKEN,
      GH_BIN: "/nonexistent/gh",
      MCP_TRANSPORT: "stdio",
    });
    const lines: string[] = [];
    const results = await runStartupChecks(config, {
      timeoutMs: 1000,
      write: (line) => lines.push(line),
    });
    const opencode = byId(results, "opencode");
    assert.equal(opencode.status, "FAIL");
    assert.equal(
      opencode.message,
      `connection refused at http://127.0.0.1:${ocPort} (is OPENCODE_URL's port right?)`,
    );
    const openchamber = byId(results, "openchamber");
    assert.equal(openchamber.status, "FAIL");
    assert.match(openchamber.message, new RegExp(`at http://127\\.0\\.0\\.1:${port}`));
    assert.equal(openchamber.message.includes("user"), false);
    assertNoSecret(lines.join("\n"), [OCB_TOKEN]);
    assert.equal(lines.join("\n").includes("user:"), false);
    assert.equal(byId(results, "github").status, "FAIL");
    assert.match(byId(results, "github").message, /gh executable not found/);
    assert.equal(byId(results, "http").status, "SKIP");
    assert.match(lines.at(-1) ?? "", /^startup checks: \d+ ok, \d+ warn, \d+ fail, \d+ skip$/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("startup checks report OpenCode 401 and rejected GitHub token without secrets", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-startup-401-"));
  const fakeOpencode = await startFakeOpenCode({ password: OC_PASSWORD });
  const ghPath = await makeFakeGh(path.join(base, "gh"), [], {
    authFailWith: `Bad credentials for token ${GH_SECRET}`,
  });
  try {
    const config = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: fakeOpencode.url,
      OPENCODE_SERVER_PASSWORD: "wrong-password-value",
      GH_BIN: ghPath,
      GH_TOKEN: GH_SECRET,
      MCP_TRANSPORT: "http",
    });
    const lines: string[] = [];
    const results = await runStartupChecks(config, {
      timeoutMs: 3000,
      write: (line) => lines.push(line),
    });
    const opencode = byId(results, "opencode");
    assert.equal(opencode.status, "FAIL");
    assert.match(opencode.message, /HTTP 401 bad credentials/);
    const github = byId(results, "github");
    assert.equal(github.status, "FAIL");
    assert.match(github.message, /GH_TOKEN rejected by gh auth status/);
    assert.equal(byId(results, "openchamber").status, "SKIP");
    assert.equal(byId(results, "http").status, "FAIL");
    assert.match(byId(results, "http").message, /MCP_HTTP_TOKEN is not set/);
    assertNoSecret(lines.join("\n"), [OC_PASSWORD, GH_SECRET, "wrong-password-value"]);
  } finally {
    await fakeOpencode.close();
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("startup checks report an unwritable projects folder with uid and gid", async (t) => {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (uid === undefined || gid === undefined || uid === 0) {
    t.skip("cannot make a folder unwritable for uid 0");
    return;
  }
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-startup-ro-"));
  await fs.chmod(base, 0o500);
  try {
    const stat = await fs.stat(base);
    const config = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: `http://127.0.0.1:${await closedPort()}`,
      GH_BIN: "/nonexistent/gh",
      STARTUP_CHECKS: "on",
    });
    const lines: string[] = [];
    const results = await runStartupChecks(config, {
      timeoutMs: 1000,
      write: (line) => lines.push(line),
    });
    const projects = byId(results, "projects");
    assert.equal(projects.status, "FAIL");
    assert.match(projects.message, /is not writable/);
    assert.equal(projects.message.includes(`running uid:gid ${uid}:${gid}`), true);
    assert.equal(
      projects.message.includes(`folder owner uid:gid ${stat.uid}:${stat.gid}`),
      true,
    );
    assert.match(lines[0] ?? "", /^startup check: projects FAIL /);
  } finally {
    await fs.chmod(base, 0o700);
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("startup checks report half-configured OpenChamber and time out a hanging server", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-startup-half-"));
  const hanging = http.createServer(() => {
    // never answer
  });
  await new Promise<void>((resolve) => hanging.listen(0, "127.0.0.1", resolve));
  const port = (hanging.address() as AddressInfo).port;
  try {
    const urlOnly = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: `http://127.0.0.1:${port}`,
      OPENCHAMBER_URL: "http://127.0.0.1:1",
      GH_BIN: "/nonexistent/gh",
    });
    const lines: string[] = [];
    const results = await runStartupChecks(urlOnly, {
      timeoutMs: 100,
      write: (line) => lines.push(line),
    });
    assert.equal(byId(results, "openchamber").status, "WARN");
    assert.match(byId(results, "openchamber").message, /OPENCHAMBER_TOKEN is not/);
    assert.equal(byId(results, "opencode").status, "FAIL");
    assert.match(byId(results, "opencode").message, /timed out after 100 ms/);

    const tokenOnly = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: `http://127.0.0.1:${port}`,
      OPENCHAMBER_TOKEN: OCB_TOKEN,
      GH_BIN: "/nonexistent/gh",
    });
    const tokenResults = await runStartupChecks(tokenOnly, {
      timeoutMs: 100,
      write: () => undefined,
    });
    assert.equal(byId(tokenResults, "openchamber").status, "WARN");
    assert.match(byId(tokenResults, "openchamber").message, /OPENCHAMBER_URL is not/);

    const ownersEmpty = loadConfig({
      PROJECTS_DIR: base,
      OPENCODE_URL: `http://127.0.0.1:${port}`,
      ALLOWED_OWNERS: "",
    });
    const ownerResults = await runStartupChecks(ownersEmpty, {
      timeoutMs: 100,
      write: () => undefined,
    });
    assert.equal(byId(ownerResults, "owners").status, "WARN");
    assert.match(byId(ownerResults, "owners").message, /ALLOWED_OWNERS is empty: any GitHub owner may be cloned/);
    assertNoSecret(lines.join("\n"), [OCB_TOKEN]);
  } finally {
    hanging.closeAllConnections?.();
    await new Promise<void>((resolve) => hanging.close(() => resolve()));
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("STARTUP_CHECKS=off disables every startup check and writes nothing", async () => {
  const config = loadConfig({
    STARTUP_CHECKS: "off",
    PROJECTS_DIR: "/nonexistent/projects",
    OPENCODE_URL: "http://127.0.0.1:1",
    GH_TOKEN: GH_SECRET,
    MCP_TRANSPORT: "http",
  });
  const lines: string[] = [];
  const results = await runStartupChecks(config, {
    timeoutMs: 50,
    write: (line) => lines.push(line),
  });
  assert.deepEqual(results, []);
  assert.deepEqual(lines, []);
});

test("redactUrl strips credentials and query from URLs", () => {
  assert.equal(redactUrl("http://user:pass@example.test:4096/api?token=secret"), "http://example.test:4096/api");
  assert.equal(redactUrl("http://127.0.0.1:4096/"), "http://127.0.0.1:4096");
  assert.equal(redactUrl("not a url"), "not a url");
});
