import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// Static checks of the Docker files. They read the files as text, so
// they need neither Docker nor a YAML parser, and run offline.
const root = process.cwd();
const read = (name: string): string => fs.readFileSync(path.join(root, name), "utf8");

const SECRET_KEYS = ["MCP_HTTP_TOKEN", "OPENCODE_SERVER_PASSWORD", "OPENCODE_TOKEN", "OPENCHAMBER_TOKEN", "GH_TOKEN"];

test("compose.yaml shares the host network and publishes no ports", () => {
  const compose = read("compose.yaml");
  assert.match(compose, /^\s+network_mode: host$/m);
  assert.doesNotMatch(compose, /^\s+ports:/m);
});

test("compose.yaml binds the MCP endpoint to 127.0.0.1 over HTTP", () => {
  const compose = read("compose.yaml");
  assert.match(compose, /^\s+MCP_HTTP_HOST: 127\.0\.0\.1$/m);
  assert.match(compose, /^\s+MCP_TRANSPORT: http$/m);
});

test("compose.yaml mounts PROJECTS_DIR at the same path inside", () => {
  const compose = read("compose.yaml");
  const mount = compose.match(/^\s+- "\$\{PROJECTS_DIR([^}]*)\}:\$\{PROJECTS_DIR([^}]*)\}"$/m);
  assert.ok(mount, "PROJECTS_DIR bind mount with the same source and target");
  assert.equal(mount[1], mount[2]);
  assert.match(compose, /^\s+PROJECTS_DIR: "\$\{PROJECTS_DIR/m);
});

test("compose.yaml runs as the host user, restarts and has a healthcheck", () => {
  const compose = read("compose.yaml");
  assert.match(compose, /^name: oc-openchamber-mcp$/m);
  assert.match(compose, /^\s+user: "\$\{HOST_UID[^}]*\}:\$\{HOST_GID[^}]*\}"$/m);
  assert.match(compose, /^\s+restart: unless-stopped$/m);
  assert.match(compose, /^\s+opencode\.project: openchamber-mcp$/m);
  assert.match(compose, /^\s+healthcheck:$/m);
});

test("compose.yaml builds from CONTROL_CODE_DIR for split installs", () => {
  const compose = read("compose.yaml");
  assert.match(compose, /^\s+context: \$\{CONTROL_CODE_DIR:-\.\}$/m);
  assert.match(compose, /^\s+dockerfile: Dockerfile$/m);
});

test("compose.yaml holds no secret values", () => {
  const compose = read("compose.yaml");
  for (const key of SECRET_KEYS) {
    assert.doesNotMatch(compose, new RegExp(`${key}\\s*[:=]`), `${key} must come from .env, not compose.yaml`);
  }
});

test(".env.example leaves every secret empty", () => {
  const lines = read(".env.example").split("\n");
  for (const key of SECRET_KEYS) {
    assert.ok(lines.includes(`${key}=`), `${key}= is present and empty`);
  }
  for (const line of lines) {
    const [key, ...rest] = line.split("=");
    if (SECRET_KEYS.includes(key)) assert.equal(rest.join("="), "", `${key} has no value`);
  }
});

test(".env is gitignored and kept out of the Docker build context", () => {
  assert.match(read(".gitignore"), /^\.env$/m);
  const dockerignore = read(".dockerignore").split("\n");
  assert.equal(dockerignore.find((l) => l.trim() && !l.startsWith("#")), "*");
  assert.ok(!dockerignore.some((l) => l.startsWith("!.env")), ".env is never re-included");
});

test("Dockerfile ships the committed dist/ without compiling", () => {
  const instructions = read("Dockerfile")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  assert.match(instructions, /^FROM node:20-bookworm-slim$/m);
  assert.match(instructions, /npm ci --omit=dev/);
  assert.match(instructions, /^COPY dist \.\/dist$/m);
  assert.doesNotMatch(instructions, /\btsc\b|npm run build|npm install\b/);
});
