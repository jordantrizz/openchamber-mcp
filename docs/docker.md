---
title: Running openchamber-mcp in Docker
description: Run openchamber-mcp as one container next to OpenCode and OpenChamber on the same host, serving Streamable HTTP over loopback.
slug: /guides/docker
---

Run openchamber-mcp as one container next to OpenCode and OpenChamber on the same host, serving Streamable HTTP over loopback. Status: this image has not been built or run yet; the files are checked statically only (docker compose config and offline tests).

## What it does

- One container on the same host as OpenCode/OpenChamber, with `network_mode: host` so it can reach both on host loopback.
- The MCP listens on `http://127.0.0.1:${MCP_HTTP_PORT}/mcp` only and requires the bearer token; no ports are published.
- `PROJECTS_DIR` is mounted at the same absolute path inside and outside the container, so paths the tools return are paths OpenCode can open.
- Runs as `HOST_UID:HOST_GID` so cloned files belong to the host user.
- `restart: unless-stopped` keeps it running, and the healthcheck POSTs `/mcp` without a token and expects `401`.

## Configure .env

```bash
cp .env.example .env && chmod 600 .env
```

Then fill in `.env`:

| Key | Where it comes from |
|---|---|
| `HOST_UID` | `id -u` of the user that owns the projects folder |
| `HOST_GID` | `id -g` of the user that owns the projects folder |
| `PROJECTS_DIR` | Absolute path of the projects folder (no `~`), e.g. `/srv/projects` |
| `MCP_HTTP_PORT` | Any free loopback port, e.g. `3333` |
| `MCP_HTTP_TOKEN` | A random token, e.g. `openssl rand -hex 32`; `./control.sh setup` generates one when this is empty |
| `OPENCODE_URL` | The URL the OpenCode server listens on; its port must match the port OpenCode actually uses (default `http://127.0.0.1:4096`) |
| `OPENCODE_SERVER_USERNAME` | The basic-auth username the OpenCode server was started with (default `opencode`; leave empty if auth is off) |
| `OPENCODE_SERVER_PASSWORD` | The basic-auth password the OpenCode server was started with (not generated; leave commented out if auth is off) |
| `OPENCODE_TOKEN` | A bearer token only if the server uses one instead of basic auth |
| `OPENCHAMBER_URL` | OpenChamber's URL on this host (default port `3000`); optional |
| `OPENCHAMBER_TOKEN` | See [OpenChamber client token](#openchamber-client-token); left unset until a real client token is known |
| `GH_TOKEN` | From `gh auth token`, or a fine-grained token with read access to the repos; not generated |
| `ALLOWED_OWNERS` | Comma-separated GitHub owners, e.g. `acme` |

`./control.sh setup` fills every empty secret-looking key in `.env` with a
random value, so `.env.example` leaves only `MCP_HTTP_TOKEN` empty and keeps
`GH_TOKEN`, `OPENCODE_SERVER_PASSWORD`, `OPENCODE_TOKEN` and
`OPENCHAMBER_TOKEN` commented out. Uncomment and fill a credential only with a
real value; a generated value would leave `gh` unauthenticated and OpenCode
auth failing. A missing value is treated as unset by the server.

### OpenChamber client token

OpenChamber accepts a client bearer token on its API (see [How OpenChamber lists projects](./openchamber.md)), but this project has not verified a command that prints one. `openchamber connect-url` creates a pairing link for another OpenChamber app, not a bare token. Until that is confirmed, leave `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` empty: sessions are still created, `session_create` reports that OpenChamber registration was not done, and the folder can be added in the OpenChamber UI.

## Build and run

For everyday operations use `./control.sh` (`./control.sh help`): first-time
`./control.sh create dev`, then `./control.sh status`, `./control.sh logs`,
`./control.sh rebuild` and `./control.sh stop`. The [Docker operations](./guides/docker-operations.md)
page lists the full command surface.

Or run Compose directly on your server:

```bash
docker compose build
docker compose up -d
docker compose ps
```

Look for `healthy` in `docker compose ps`. Smoke check:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3333/mcp
```

This prints `401` without a token. These commands have not been run by this project yet.

## Update, logs, stop

`./control.sh rebuild`, `./control.sh logs`, `./control.sh stop`, or directly:

```bash
git pull && docker compose build && docker compose up -d
docker compose logs -f
docker compose down
```

`dist/` is committed and must match `src/` (`npm run build:check`) before building.

## Reach it from another machine

The MCP stays on `127.0.0.1`; use your own tunnel or proxy and keep the bearer token.

SSH tunnel from the client:

```bash
ssh -N -L 3333:127.0.0.1:3333 user@server
```

The client then uses `http://127.0.0.1:3333/mcp`.

Reverse proxy example (Caddy):

```text
mcp.example.com {
  reverse_proxy 127.0.0.1:3333
}
```

The proxy must pass the `Authorization` header and use TLS.

## Troubleshooting health

Check `docker compose logs` first for the startup checks and error lines. At
launch the server runs the checks once, in parallel with a short timeout each,
and writes one line per check plus a summary to stderr (never to stdout, which
is the MCP channel):

```text
startup check: projects OK /srv/projects is writable
startup check: opencode OK v2.5.1 at http://127.0.0.1:4096
startup check: github WARN GH_TOKEN not set; gh auth status not checked
startup check: openchamber SKIP registration off (OPENCHAMBER_URL and OPENCHAMBER_TOKEN not set)
startup check: owners WARN ALLOWED_OWNERS is empty: any GitHub owner may be cloned
startup check: http OK MCP_HTTP_TOKEN is set
startup checks: 3 ok, 2 warn, 0 fail, 1 skip
```

Set `STARTUP_CHECKS=off` to disable them. They never log a secret value, its
length or a prefix, strip credentials from URLs, and a failing check only
warns: it never stops the server or changes the Docker healthcheck. The common
causes:

| Symptom | Cause and fix |
|---|---|
| OpenCode connection refused | `OPENCODE_URL` points at the wrong port; use the port the OpenCode server actually listens on (default `4096`). |
| OpenCode HTTP 401 | Wrong `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` or `OPENCODE_TOKEN` for that server. |
| Projects folder not writable | `HOST_UID` / `HOST_GID` do not match the owner of `PROJECTS_DIR`; the startup line prints both uid:gid pairs. Set them to `id -u` / `id -g` of that host user. |
| `gh` not authenticated | A missing, rejected or generated `GH_TOKEN`; set `GH_TOKEN` from `gh auth token` in `.env`, or leave it unset if public `gh` access is enough. |
| `.env` edits have no effect | Recreate the container with `docker compose up -d` (or `./control.sh restart` for non-env edits); an existing container keeps its old environment. |

## Security notes

- Secrets live only in `.env` (gitignored, and excluded from the build context by `.dockerignore`).
- `docker compose config` prints `.env` values when `.env` exists, so do not paste its output.
- The container shares the host network, so anything on host loopback is reachable from it.
