# Changelog

All notable changes to this project are documented in this file.

## [0.3.1] - 2026-12-23

### Added

- Docusaurus 3 documentation site under `website/` with content in `docs/`, local search, an explicit sidebar, a GitHub Pages workflow and `scripts/check-docs-site.sh`; `README.md` slimmed to a docs index.
- Docker guide troubleshooting table for health failures (OpenCode port, projects folder ownership, `gh` auth, recreating after `.env` edits).
- Startup checks in both transports: once at launch the server logs in parallel, with about 5 s timeouts, whether `PROJECTS_DIR` is writable (with running and owner uid:gid), OpenCode is reachable and authenticated, `gh auth status` accepts `GH_TOKEN` and reports a login, OpenChamber is configured and reachable, `ALLOWED_OWNERS` is empty, and HTTP mode has `MCP_HTTP_TOKEN`; secret values, lengths and prefixes are never logged, URL credentials are stripped, and `STARTUP_CHECKS=off` disables them. Offline tests cover OK, refused, 401, rejected token, unwritable folder, timeouts and disabled checks.

### Changed

- Renamed `compose.yaml` to `docker-compose.yml` so `control.sh` and `docker compose` both find it.

### Fixed

- `.env.example` leaves `GH_TOKEN`, `OPENCODE_SERVER_PASSWORD`, `OPENCODE_TOKEN` and `OPENCHAMBER_TOKEN` commented out so `./control.sh setup` only generates `MCP_HTTP_TOKEN` instead of unusable generated credentials.

## [0.3.0] - 2026-12-17

### Added

- `control.sh` Docker operations script copied from the `lmt-skills-docker-control-sh` skill, `compose.yaml` builds from `${CONTROL_CODE_DIR:-.}` for split installs, runtime files ignored in `.gitignore`, and a README "Docker operations" section.

### Known limitation

- `control.sh` shifts `APP_PORT` for worktree instances, but `compose.yaml` listens on `MCP_HTTP_PORT`, so run one instance per host.

## [0.2.0] - 2026-12-16

### Added

- Docker deployment: `Dockerfile`, `compose.yaml`, `.env.example`, `.dockerignore`, `scripts/healthcheck.mjs`, `docs/docker.md`, with offline checks in `test/docker.test.ts` and `test/healthcheck.test.ts`. The Docker image is untested at runtime (not built or run yet).

### Fixed

- `npm run build:check` now fails on new untracked and stale files in `dist/`; `npm run build` keeps `dist/index.js` executable.

## [0.1.0] - 2026-12-16

First release.

### Added

- MCP server for OpenChamber and OpenCode with stdio and Streamable HTTP transports.
- Git tools: `project_clone`, `project_list`, `project_pull` and `health`, with every path confined to `PROJECTS_DIR` and an optional `ALLOWED_OWNERS` list.
- Background org cloning jobs: `org_clone`, `job_status` and `job_list`, with bounded concurrency and existing folders skipped.
- OpenCode v2 session tools: `session_create`, `session_prompt`, `session_status`, `session_messages`, `session_abort` and `session_list`, with trimmed message output and OpenChamber project registration.
- Combined flows: `org_audit` and `project_start`.
- Streamable HTTP transport on `/mcp` requiring a bearer token (`MCP_TRANSPORT=http`, `MCP_HTTP_TOKEN`), returning `401` with `WWW-Authenticate: Bearer` without it and sharing jobs across requests.
- Committed `dist/` so `npx -y github:jordantrizz/openchamber-mcp` runs without a build step or devDependencies.
- Usage documentation for Claude Desktop, Claude Code, OpenCode, MCPHub and Streamable HTTP, a security section, and a systemd user unit example.
- Acceptance driver `scripts/call-tool.mjs`, live acceptance against OpenCode and github.com, and an offline test suite.

### Changed

- Documented the OpenCode v2 HTTP routes and how OpenChamber registers project folders.
