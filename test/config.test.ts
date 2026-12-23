import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig, redactedConfig } from "../src/config.js";

test("loadConfig applies defaults", () => {
  const config = loadConfig({});
  assert.equal(config.projectsDir, path.join(os.homedir(), "projects"));
  assert.deepEqual(config.allowedOwners, []);
  assert.equal(config.gitBaseUrl, "https://github.com");
  assert.equal(config.ghBin, "gh");
  assert.equal(config.gitBin, "git");
  assert.equal(config.ghToken, undefined);
  assert.equal(config.githubApiUrl, "https://api.github.com");
  assert.equal(config.opencodeUrl, "http://127.0.0.1:4096");
  assert.equal(config.opencodeUsername, "opencode");
  assert.equal(config.opencodePassword, undefined);
  assert.equal(config.opencodeToken, undefined);
  assert.equal(config.transport, "stdio");
  assert.equal(config.httpHost, "127.0.0.1");
  assert.equal(config.httpPort, 3333);
  assert.equal(config.httpToken, undefined);
  assert.equal(config.startupChecks, true);
});

test("loadConfig disables startup checks only for STARTUP_CHECKS=off", () => {
  assert.equal(loadConfig({ STARTUP_CHECKS: "off" }).startupChecks, false);
  assert.equal(loadConfig({ STARTUP_CHECKS: " OFF " }).startupChecks, false);
  assert.equal(loadConfig({ STARTUP_CHECKS: "on" }).startupChecks, true);
  assert.equal(loadConfig({ STARTUP_CHECKS: "" }).startupChecks, true);
});

test("loadConfig parses ALLOWED_OWNERS", () => {
  const config = loadConfig({ ALLOWED_OWNERS: " Acme , OTHER,foo " });
  assert.deepEqual(config.allowedOwners, ["acme", "other", "foo"]);
  assert.deepEqual(loadConfig({ ALLOWED_OWNERS: "  , " }).allowedOwners, []);
});

test("loadConfig expands ~ in PROJECTS_DIR", () => {
  assert.equal(loadConfig({ PROJECTS_DIR: "~" }).projectsDir, os.homedir());
  assert.equal(loadConfig({ PROJECTS_DIR: "~/work/projects" }).projectsDir, path.join(os.homedir(), "work", "projects"));
  assert.equal(loadConfig({ PROJECTS_DIR: "relative/dir" }).projectsDir, path.resolve("relative/dir"));
});

test("loadConfig reads transport and auth settings", () => {
  const config = loadConfig({
    MCP_TRANSPORT: "http",
    MCP_HTTP_PORT: "4444",
    MCP_HTTP_HOST: "0.0.0.0",
    MCP_HTTP_TOKEN: "http-secret-value",
    GH_TOKEN: "gh-secret-value",
    OPENCODE_SERVER_PASSWORD: "pw-secret-value",
    OPENCODE_TOKEN: "tok-secret-value",
  });
  assert.equal(config.transport, "http");
  assert.equal(config.httpPort, 4444);
  assert.equal(config.httpHost, "0.0.0.0");
  assert.equal(config.httpToken, "http-secret-value");
  assert.equal(config.ghToken, "gh-secret-value");
  assert.equal(config.opencodePassword, "pw-secret-value");
  assert.equal(config.opencodeToken, "tok-secret-value");
});

test("redactedConfig shows secrets as set or unset without their values", () => {
  const config = loadConfig({
    GH_TOKEN: "gh-secret-value",
    OPENCODE_SERVER_PASSWORD: "pw-secret-value",
  });
  const redacted = redactedConfig(config);
  assert.equal(redacted.ghToken, "set");
  assert.equal(redacted.opencodePassword, "set");
  assert.equal(redacted.opencodeToken, "unset");
  assert.equal(redacted.httpToken, "unset");
  const serialized = JSON.stringify(redacted);
  assert.equal(serialized.includes("gh-secret-value"), false);
  assert.equal(serialized.includes("pw-secret-value"), false);
  assert.equal(redacted.projectsDir, config.projectsDir);
});
