---
title: Security
description: Path confinement, owner allow-listing, no-overwrite rules, secret handling, HTTP bearer auth and Docker hardening in openchamber-mcp.
---

openchamber-mcp runs with your host user's access to git, `gh` and the OpenCode
server, so its guardrails are enforced in code rather than left to prompts.

## Project folder boundary

- Every path argument is resolved against `PROJECTS_DIR`; relative paths stay
  under it and absolute paths must already be inside it.
- Paths containing `..` or escaping through a symlink are refused.
- Folder names are checked before use and may only contain letters, digits,
  `.`, `_` and `-`.
- Files are cloned under `PROJECTS_DIR` and nowhere else.

## GitHub owners

`ALLOWED_OWNERS` is a comma-separated list of GitHub orgs/users that may be
cloned. When it is empty any owner is allowed; when set, any other owner is
refused before cloning or listing repositories.

## Existing folders are never overwritten

- A clone into an existing folder is refused and nothing is changed.
- Org cloning skips folders that already exist and never deletes them.
- A repository that fails to pull is reported for that repository only.

## Secrets

- `GH_TOKEN`, `OPENCODE_SERVER_PASSWORD`, `OPENCODE_TOKEN`, `OPENCHAMBER_TOKEN`
  and `MCP_HTTP_TOKEN` are never logged or returned by a tool.
- Remote URLs are stripped of credentials before they appear in output.
- The `health` tool reports the effective configuration with each secret as
  `set` or `unset`.
- Startup checks never log a secret value, its length or a prefix, and strip
  credentials from URLs before printing them.
- Keep secrets in the environment, `.env` (gitignored), the systemd
  environment file, or the client's environment; never commit them.

## Streamable HTTP

- HTTP mode refuses to start without `MCP_HTTP_TOKEN` (exit code 2).
- It binds to `127.0.0.1` by default and requires
  `Authorization: Bearer <token>` on every request, returning `401` otherwise.
- The example systemd user unit sets `NoNewPrivileges=yes`.
- Expose it to other machines only through a TLS tunnel or reverse proxy that
  forwards the `Authorization` header; do not bind it to a public interface.

## Docker

- `.env` is gitignored and excluded from the Docker build context by
  `.dockerignore`; `.env.example` leaves every secret empty.
- The container shares the host network so it can reach OpenCode on host
  loopback; nothing is published on external interfaces because the MCP binds
  to `127.0.0.1`.
- The container healthcheck POSTs to `/mcp` without a token and expects `401`,
  so the token is not embedded in the check.
- `docker compose config` prints `.env` values when a `.env` file exists; do
  not paste its output.
- The Docker image has not been built or run by this project yet; the files
  are checked statically. See the [Docker guide](../docker.md).
