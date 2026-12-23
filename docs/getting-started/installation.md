---
title: Installation and quick start
description: Run openchamber-mcp from GitHub with npx on the host that runs OpenCode, or build it from source.
---

openchamber-mcp runs next to the OpenCode server, not on the client machine:
cloned repositories must land in a folder OpenCode can open. No build step is
needed because the built `dist/` is committed.

## Requirements

- Node.js 20 or newer.
- `git`, and optionally the GitHub CLI `gh`. When `gh` is missing, org listing
  falls back to the GitHub REST API through `GITHUB_API_URL`.
- An OpenCode server with the v2 HTTP API reachable at `OPENCODE_URL`.
- Optional: OpenChamber, if you want `session_create` to register new session
  folders as projects.

## Quick start

Start the server on the same machine as OpenCode:

```bash
OPENCODE_URL=http://127.0.0.1:4096 \
OPENCODE_SERVER_PASSWORD=<opencode-password> \
PROJECTS_DIR=~/projects \
npx -y github:jordantrizz/openchamber-mcp
```

Override `OPENCODE_URL`, `OPENCODE_SERVER_PASSWORD`, `PROJECTS_DIR` and the rest
of the variables in [Configuration](./configuration.md). The server speaks MCP
over stdio by default.

Add it to your MCP client with the examples in [Connect a client](./clients.md).
For example, ask Claude to clone a repository and start a session:

> Clone every repo in `acme` into `~/projects/acme-audit` and start an audit session.

That is the `org_audit` tool with:

```json
{"owner": "acme", "dest": "acme-audit", "prompt": "Audit these repos for security issues."}
```

The server returns a `job_id`; poll `job_status`, or use the reference page for
each tool's input and an example.

## Check the environment

Call the `health` tool with `{}`. It checks the projects folder, `git`, `gh`,
the OpenCode server and the effective configuration with every secret shown as
`set` or `unset`.

## Run over Streamable HTTP

```bash
MCP_TRANSPORT=http MCP_HTTP_TOKEN=<token> npx -y github:jordantrizz/openchamber-mcp
```

The endpoint is `http://127.0.0.1:3333/mcp` and every request needs
`Authorization: Bearer <token>`. See [Streamable HTTP and systemd](../guides/streamable-http.md)
for the systemd user service and [Docker](../docker.md) for the container
deployment.

## Build from source

```bash
npm install
npm run build
npm test
```

`npm run build` compiles `src/` to the committed `dist/`. Run
`npm run build:check` after source changes to confirm `dist/` matches `src/`.
