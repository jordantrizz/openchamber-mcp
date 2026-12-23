---
title: Streamable HTTP and systemd
description: Run openchamber-mcp as a loopback Streamable HTTP service with a bearer token, including a systemd user unit example.
---

In HTTP mode openchamber-mcp serves MCP Streamable HTTP on
`http://127.0.0.1:3333/mcp` and requires a bearer token on every request.

## Start the server

```bash
MCP_TRANSPORT=http \
MCP_HTTP_TOKEN=<token> \
OPENCODE_URL=http://127.0.0.1:4096 \
OPENCODE_SERVER_PASSWORD=<opencode-password> \
npx -y github:jordantrizz/openchamber-mcp
```

- `MCP_HTTP_TOKEN` is required: the server prints an error and exits with code
  2 when `MCP_TRANSPORT=http` and the token is missing.
- `MCP_HTTP_HOST` defaults to `127.0.0.1` and `MCP_HTTP_PORT` defaults to
  `3333`.
- Every request must send `Authorization: Bearer <token>`. Requests without
  it get `401 Unauthorized` with `WWW-Authenticate: Bearer`.
- Only `POST /mcp` is served; other paths return `404` and other methods `405`.
- Background jobs are shared across requests, so a job started by one call can
  be polled from another.

See [Connect a client](../getting-started/clients.md#mcphub-over-streamable-http)
for a MCPHub `streamable-http` entry that passes the token header.

## systemd user service

Copy the example unit and create its environment file:

```bash
cp examples/openchamber-mcp.service ~/.config/systemd/user/
mkdir -p ~/.config/openchamber-mcp
```

Put the required keys in `~/.config/openchamber-mcp/env`:

```bash
MCP_TRANSPORT=http
MCP_HTTP_TOKEN=<random-token>
OPENCODE_URL=http://127.0.0.1:4096
OPENCODE_SERVER_PASSWORD=<opencode-password>
PROJECTS_DIR=/path/to/projects
```

The example unit runs `node %h/openchamber-mcp/dist/index.js`, so the checkout
is expected at `~/openchamber-mcp`; adjust `ExecStart` if yours lives elsewhere.
It also sets `NoNewPrivileges=yes` and `Restart=on-failure`. Then start it and
follow its log:

```bash
systemctl --user enable --now openchamber-mcp
journalctl --user -u openchamber-mcp -f
```

The unit file is in the repository at `examples/openchamber-mcp.service`.

## Keep it on loopback

The default bind address is `127.0.0.1`. To reach the endpoint from another
machine, keep that bind and use an SSH tunnel or a TLS reverse proxy that
forwards the `Authorization` header; see the tunnel and proxy examples in the
[Docker guide](../docker.md#reach-it-from-another-machine). A public endpoint
without TLS in front of the bearer token exposes the token and every tool.
