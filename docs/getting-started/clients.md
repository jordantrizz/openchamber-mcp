---
title: Connect a client
description: Configure Claude Desktop, Claude Code, OpenCode and MCPHub to use openchamber-mcp over stdio or Streamable HTTP.
---

Replace placeholders such as `<opencode-url>`, `<opencode-password>`,
`<token>` and `acme` with your values, and keep secrets in the client
environment rather than in a committed file. Every tool is available to any
client configured below.

## Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "openchamber": {
      "command": "npx",
      "args": ["-y", "github:jordantrizz/openchamber-mcp"],
      "env": {
        "OPENCODE_URL": "<opencode-url>",
        "OPENCODE_SERVER_PASSWORD": "<opencode-password>",
        "PROJECTS_DIR": "~/projects",
        "ALLOWED_OWNERS": "acme"
      }
    }
  }
}
```

Restart Claude Desktop after saving. The server runs over stdio on the same
machine as OpenCode.

## Claude Code

Add the server with the CLI:

```bash
claude mcp add openchamber --env OPENCODE_URL=<opencode-url> --env OPENCODE_SERVER_PASSWORD=<opencode-password> --env PROJECTS_DIR=~/projects -- npx -y github:jordantrizz/openchamber-mcp
```

## OpenCode

OpenCode V2 keeps local MCP servers under `mcp.servers` in `opencode.jsonc`
(or `opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "openchamber": {
        "type": "local",
        "command": ["npx", "-y", "github:jordantrizz/openchamber-mcp"],
        "environment": {
          "OPENCODE_URL": "<opencode-url>",
          "OPENCODE_SERVER_PASSWORD": "{env:OPENCODE_SERVER_PASSWORD}",
          "PROJECTS_DIR": "~/projects",
          "ALLOWED_OWNERS": "acme"
        }
      }
    }
  }
}
```

`{env:NAME}` is OpenCode's environment substitution; keep secrets in the
environment rather than in the file. OpenCode reloads config changes without a
restart.

## MCPHub over stdio

Add a stdio entry to `mcp_settings.json`:

```json
{
  "mcpServers": {
    "openchamber": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:jordantrizz/openchamber-mcp"],
      "env": {
        "OPENCODE_URL": "<opencode-url>",
        "OPENCODE_SERVER_PASSWORD": "${OPENCODE_SERVER_PASSWORD}",
        "PROJECTS_DIR": "~/projects",
        "ALLOWED_OWNERS": "acme"
      }
    }
  }
}
```

MCPHub expands `${NAME}` from its process environment.

## MCPHub over Streamable HTTP

When openchamber-mcp runs with `MCP_TRANSPORT=http` (see
[Streamable HTTP and systemd](../guides/streamable-http.md)), point MCPHub at
its loopback endpoint and pass the bearer token in a header:

```json
{
  "mcpServers": {
    "openchamber": {
      "type": "streamable-http",
      "url": "http://127.0.0.1:3333/mcp",
      "headers": {
        "Authorization": "Bearer ${MCP_HTTP_TOKEN}"
      }
    }
  }
}
```

`MCP_HTTP_TOKEN` is expanded from MCPHub's own environment, so the token is not
stored in the JSON file.

## Streamable HTTP clients

Clients that support MCP Streamable HTTP use:

- URL: `http://127.0.0.1:3333/mcp` (change the host or port with
  `MCP_HTTP_HOST` / `MCP_HTTP_PORT`)
- Header: `Authorization: Bearer <token>`

Requests without that header receive `401 Unauthorized`. See
[Docker](../docker.md) for running the endpoint as a container.
