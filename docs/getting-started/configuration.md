---
title: Configuration
description: Every environment variable that configures openchamber-mcp, its default and what it controls.
---

The server reads its configuration from the environment. Empty values are
treated as unset, and `~` at the start of a path expands to the home directory
of the user running the server.

## Server and transport

| Variable | Default | Purpose |
|---|---|---|
| `PROJECTS_DIR` | `~/projects` | Base folder for every clone. Every path passed to a tool must resolve inside it. |
| `MCP_TRANSPORT` | `stdio` | `stdio` or `http` (Streamable HTTP). Any value other than `http` uses stdio. |
| `MCP_HTTP_HOST` | `127.0.0.1` | Listen address in HTTP mode. Keep it on loopback. |
| `MCP_HTTP_PORT` | `3333` | Listen port in HTTP mode. |
| `MCP_HTTP_TOKEN` | unset | Required bearer token in HTTP mode; the server exits with code 2 when it is missing. |
| `STARTUP_CHECKS` | on | `off` disables the one-time startup checks logged to stderr at launch. |

### Startup checks

At launch, in both stdio and HTTP mode (in HTTP mode right after it starts
listening), the server runs environment checks once in parallel with a short
(~5 s) timeout per check and writes one `startup check: ...` line per check
plus a summary to stderr. It checks that `PROJECTS_DIR` exists and is writable
(printing the running and folder-owner uid:gid on failure), that OpenCode is
reachable with accepted credentials, that `gh auth status` accepts `GH_TOKEN`
and reports a login, whether OpenChamber is configured and reachable, whether
`ALLOWED_OWNERS` is empty, and whether HTTP mode has `MCP_HTTP_TOKEN`. Secret
values, lengths and prefixes are never logged and credentials are stripped from
URLs. A failing check only warns; it never stops the server or changes the
Docker healthcheck. Set `STARTUP_CHECKS=off` to disable them. The [Docker
guide](../docker.md#troubleshooting-health) shows sample lines.

## OpenCode

| Variable | Default | Purpose |
|---|---|---|
| `OPENCODE_URL` | `http://127.0.0.1:4096` | Base URL of the OpenCode server. |
| `OPENCODE_SERVER_USERNAME` | `opencode` | HTTP basic auth username when OpenCode has auth enabled. |
| `OPENCODE_SERVER_PASSWORD` | unset | HTTP basic auth password. Leave unset when auth is off. |
| `OPENCODE_TOKEN` | unset | Bearer token, only if the OpenCode server uses one instead of basic auth. |
| `OPENCODE_API` | `v2` | OpenCode API generation. Only `v2` is implemented. |

## OpenChamber

| Variable | Default | Purpose |
|---|---|---|
| `OPENCHAMBER_URL` | unset | OpenChamber base URL. |
| `OPENCHAMBER_TOKEN` | unset | OpenChamber client bearer token. When both `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are set, `session_create` registers the new session folder through `POST /api/projects/session-directory` and can create managed worktrees through `/api/git/worktrees`. The token is never returned. |

Create the client token with `./scripts/oc-generate-token.sh`: by default it asks for the OpenChamber password, or pass `--pair` to mint and redeem a single-use link through the local `openchamber connect-url` CLI instead; both verify the token, back up `.env`, write `OPENCHAMBER_TOKEN` and fill `OPENCHAMBER_URL` when it is empty. See [OpenChamber client token](../docker.md#openchamber-client-token) for its options and pairing details.

## GitHub and git

| Variable | Default | Purpose |
|---|---|---|
| `GIT_BASE_URL` | `https://github.com` | Git host base URL for `owner/repo` inputs and clone URLs. |
| `GIT_BIN` | `git` | Path or name of the `git` executable. |
| `GH_BIN` | `gh` | Path or name of the `gh` executable. When missing, org listing falls back to the GitHub REST API. |
| `GITHUB_API_URL` | `https://api.github.com` | Base URL of the GitHub REST API used when `gh` is missing. |
| `GH_TOKEN` | unset | GitHub token for private repositories and org listing. It stays on the host and is never returned by a tool. |
| `ALLOWED_OWNERS` | empty | Comma-separated GitHub orgs/users that may be cloned. Empty allows any owner. |

## Docker Compose variables

The Docker deployment reads the same variables from a `.env` file and adds the
host user mapping used by `docker-compose.yml`:

| Variable | Purpose |
|---|---|
| `HOST_UID` | UID of the host user that owns `PROJECTS_DIR` (`id -u`). |
| `HOST_GID` | GID of that host user (`id -g`). |
| `PROJECTS_DIR` | Absolute path of the projects folder, mounted at the same path inside the container. |

Copy `.env.example` to `.env`, fill it in and keep it out of git. Only
`MCP_HTTP_TOKEN` is left empty for `./control.sh setup` to generate; the
credential keys (`GH_TOKEN`, `OPENCODE_SERVER_PASSWORD`, `OPENCODE_TOKEN`,
`OPENCHAMBER_TOKEN`) are commented out and must come from their real sources.
The [Docker guide](../docker.md) explains each value, the smoke check and
troubleshooting.

## Secrets

`GH_TOKEN`, `OPENCODE_SERVER_PASSWORD`, `OPENCODE_TOKEN`, `OPENCHAMBER_TOKEN`
and `MCP_HTTP_TOKEN` are never returned or logged. The `health` tool reports
the effective configuration with each secret replaced by `set` or `unset`. See
[Security](../guides/security.md) for the full list of safeguards.
