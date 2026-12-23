---
title: openchamber-mcp
description: An MCP server that clones repositories into a safe projects folder and creates and drives OpenCode sessions that appear in OpenChamber.
slug: /
---

openchamber-mcp is an MCP server that lets an AI assistant get code onto an
OpenCode host and drive OpenCode sessions there:

- **Clone a repository into a project folder**: `https://github.com/acme/app` becomes `~/projects/app`.
- **Clone a whole GitHub org into one folder**: every repo in `acme` becomes `~/projects/acme-audit/`.
- **Create a session in that folder and give it a first prompt**, so it shows up in OpenChamber ready to watch.
- **Talk to running sessions**: send prompts, check status, read messages, abort.

It runs **on the same machine as the OpenCode server**, because cloned files
must land where OpenCode can open them.

## Why

Existing OpenCode MCP servers either wrap the `opencode` CLI (run a prompt, wait
for output) or open a folder that already exists. None of them gets code onto
the server. This one handles the git side (clone a repo or an org into a safe
base folder) and then uses OpenCode's HTTP API to create and drive sessions, so
the result appears in OpenChamber like any other project.

## How it works

```text
MCP client (Claude, etc.)
   │  MCP (stdio or Streamable HTTP)
   ▼
openchamber-mcp   ── git / gh ──►  ~/projects/<name>  (on the same host)
   │  HTTP
   ▼
OpenCode server (opencode serve, or the one OpenChamber manages)
   ▲
OpenChamber UI
```

## Start here

- [Installation and quick start](./getting-started/installation.md)
- [Connect a client](./getting-started/clients.md)
- [Configuration](./getting-started/configuration.md)
- [Streamable HTTP and systemd](./guides/streamable-http.md)
- [Docker](./docker.md)
- [Docker operations with control.sh](./guides/docker-operations.md)
- [Security](./guides/security.md)

## Reference

- [Tools reference](./reference/tools.md): every tool, its input and an example
- [OpenCode HTTP API](./opencode-api.md)
- [How OpenChamber lists projects](./openchamber.md)

## Contributing

- [Development](./contributing/development.md)
- [Releasing](./contributing/releasing.md)
- [Building and checking the docs site](./contributing/docs-site.md)

## History

- [Changelog](./history/changelog.md)
- [Plan (executed 2026-12-16)](./history/plan.md)
