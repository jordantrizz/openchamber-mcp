# Running openchamber-mcp in Docker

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
| `MCP_HTTP_TOKEN` | A random token, e.g. `openssl rand -hex 32` |
| `OPENCODE_URL` | The URL the OpenCode server listens on (default `http://127.0.0.1:4096`) |
| `OPENCODE_SERVER_USERNAME` | The basic-auth username the OpenCode server was started with (defaults to `opencode`; leave empty if auth is off) |
| `OPENCODE_SERVER_PASSWORD` | The basic-auth password the OpenCode server was started with (leave empty if auth is off) |
| `OPENCODE_TOKEN` | A bearer token only if the server uses one instead of basic auth |
| `OPENCHAMBER_URL` | OpenChamber's URL on this host (default port `3000`) |
| `OPENCHAMBER_TOKEN` | See [OpenChamber client token](#openchamber-client-token) |
| `GH_TOKEN` | A GitHub token (`gh auth token`, or a fine-grained token with read access to the repos) for private repos and org listing |
| `ALLOWED_OWNERS` | Comma-separated GitHub owners, e.g. `acme` |

### OpenChamber client token

OpenChamber accepts a client bearer token on its API (see `docs/openchamber.md`), but this project has not verified a command that prints one. `openchamber connect-url` creates a pairing link for another OpenChamber app, not a bare token. Until that is confirmed, leave `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` empty: sessions are still created, `session_create` reports that OpenChamber registration was not done, and the folder can be added in the OpenChamber UI.

## Build and run

For everyday operations use `./control.sh` (`./control.sh help`): first-time
`./control.sh create dev`, then `./control.sh status`, `./control.sh logs`,
`./control.sh rebuild` and `./control.sh stop`. The README "Docker operations"
section lists the full command surface.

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

## Security notes

- Secrets live only in `.env` (gitignored, and excluded from the build context by `.dockerignore`).
- `docker compose config` prints `.env` values when `.env` exists, so do not paste its output.
- The container shares the host network, so anything on host loopback is reachable from it.
