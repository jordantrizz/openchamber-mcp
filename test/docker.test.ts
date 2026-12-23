import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// Static checks of the Docker files. They read the files as text, so
// they need neither Docker nor a YAML parser, and run offline.
const root = process.cwd();
const read = (name: string): string => fs.readFileSync(path.join(root, name), "utf8");

const SECRET_KEYS = ["MCP_HTTP_TOKEN", "OPENCODE_SERVER_PASSWORD", "OPENCODE_TOKEN", "OPENCHAMBER_TOKEN", "GH_TOKEN"];

test("docker-compose.yml shares the host network and publishes no ports", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /^\s+network_mode: host$/m);
  assert.doesNotMatch(compose, /^\s+ports:/m);
});

test("docker-compose.yml binds the MCP endpoint to 127.0.0.1 over HTTP", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /^\s+MCP_HTTP_HOST: 127\.0\.0\.1$/m);
  assert.match(compose, /^\s+MCP_TRANSPORT: http$/m);
});

test("docker-compose.yml mounts PROJECTS_DIR at the same path inside", () => {
  const compose = read("docker-compose.yml");
  const mount = compose.match(/^\s+- "\$\{PROJECTS_DIR([^}]*)\}:\$\{PROJECTS_DIR([^}]*)\}"$/m);
  assert.ok(mount, "PROJECTS_DIR bind mount with the same source and target");
  assert.equal(mount[1], mount[2]);
  assert.match(compose, /^\s+PROJECTS_DIR: "\$\{PROJECTS_DIR/m);
});

test("docker-compose.yml runs as the host user, restarts and has a healthcheck", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /^name: oc-openchamber-mcp$/m);
  assert.match(compose, /^\s+user: "\$\{HOST_UID[^}]*\}:\$\{HOST_GID[^}]*\}"$/m);
  assert.match(compose, /^\s+restart: unless-stopped$/m);
  assert.match(compose, /^\s+opencode\.project: openchamber-mcp$/m);
  assert.match(compose, /^\s+healthcheck:$/m);
});

test("docker-compose.yml builds from CONTROL_CODE_DIR for split installs", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /^\s+context: \$\{CONTROL_CODE_DIR:-\.\}$/m);
  assert.match(compose, /^\s+dockerfile: Dockerfile$/m);
});

test("docker-compose.yml holds no secret values", () => {
  const compose = read("docker-compose.yml");
  for (const key of SECRET_KEYS) {
    assert.doesNotMatch(compose, new RegExp(`${key}\\s*[:=]`), `${key} must come from .env, not docker-compose.yml`);
  }
});

test(".env.example leaves every secret empty or commented out", () => {
  const lines = read(".env.example").split("\n");
  for (const key of SECRET_KEYS) {
    assert.ok(
      lines.includes(`${key}=`) || lines.includes(`# ${key}=`),
      `${key}= is present and empty or commented out`,
    );
  }
  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const [key, ...rest] = line.split("=");
    if (SECRET_KEYS.includes(key)) assert.equal(rest.join("="), "", `${key} has no value`);
  }
});

test(".env.example leaves only MCP_HTTP_TOKEN for control.sh to generate", () => {
  const emptyCredentialKeys = read(".env.example")
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .filter((line) => /(_KEY|_SECRET|_PASSWORD|_TOKEN|APP_KEY|SECRET)$/.test(line.split("=")[0]))
    .filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=$/.test(line))
    .map((line) => line.slice(0, -1));
  assert.deepEqual(emptyCredentialKeys, ["MCP_HTTP_TOKEN"]);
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
