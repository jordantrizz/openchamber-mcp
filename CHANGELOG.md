# Changelog

## [0.5.0] - 2026-12-23

### Added

- `session_create` accepts an optional `worktree` object `{name, branch?}`: it creates a managed git worktree through OpenChamber from a repo folder inside `PROJECTS_DIR` and starts the session in it. The result adds `worktree: {path, branch, baseCommit}`; the base is the main checkout's current `HEAD`, uncommitted changes stay behind, agent/model validation uses the worktree, and the first prompt is sent only after the session is in the worktree. Creation failures after the worktree exists report its path and leave it in place. Existing calls without `worktree` are unchanged; `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are required for the option.

### Changed

- Documented the verified OpenCode location/worktree HTTP routes and the installed OpenChamber managed-worktree API, and added offline fakes and local-git fixtures for worktree tests.
- Added a narrow `src/paths.ts` helper that accepts only worktree paths reported by the configured server for a main checkout inside `PROJECTS_DIR`; `resolveInside` and caller-supplied path checks are unchanged.

## [0.4.0] - 2026-12-23

### Added

- Session results show agent and model when OpenCode returns them; `agent_list` and `model_list` expose selectable names and `session_create` checks names before creating.
- `session_create` accepts `lead` and writes OpenChamber's internal lead marker on the OpenCode create call.
- `session_message` reads one message by id with part/offset paging up to 20,000 characters per page.
- Health reports the MCP version, tests the OpenChamber token and classifies GitHub login failures.

### Changed

- `session_messages` omits idle messages and reasoning by default; use `includeIdle` and `includeReasoning` to restore them.

All notable changes to this project are documented in this file.

## [0.3.4] - 2026-12-23

### Fixed

- `session_messages` returned the oldest messages of sessions longer than one page: the OpenCode client asked for `order=asc` without the tool's limit, so the server sent its first (oldest) page. It now asks for `order=desc` with `limit + 1` and reverses the result, so the newest messages come back oldest to newest. `omitted` is now a lower bound (`omitted > 0` means older messages exist) and the tool description says so. `session_prompt` with `wait` gets its last 3 messages the same way. The fake OpenCode server in the tests now pages like the real one.

## [0.3.3] - 2026-12-23

### Added

- README section explaining the three logins the server can use (OpenCode, optional OpenChamber registration and GitHub), what each is for, and what happens without it.

## [0.3.2] - 2026-12-23

### Added

- `scripts/oc-generate-token.sh` creates the OpenChamber client token for `.env`: password mode (default) logs in with the UI password (hidden from the terminal or read from stdin, never passed as an argument) and creates an `openchamber-mcp` client token; `--pair` uses no password and instead runs the local `openchamber connect-url` CLI, decodes its output without exposing the link, and redeems the single-use link at `POST /api/client-auth/pairing/redeem` for `clientToken`. Both modes verify the token as a bearer token, back up the env file, write `OPENCHAMBER_TOKEN` and fill `OPENCHAMBER_URL` when empty, without printing the token, link, pairing secret or response bodies. Supports `--pair`, `--url`, `--env-file`, `--label` and `--print`. Offline bash test `test/oc-generate-token.test.sh` with a fake OpenChamber and fake CLI covers both modes, `--print`, wrong password, client creation failure, rejected verification, unreachable server, cookie-jar cleanup, expired/used pairing link, missing CLI and suppressed CLI output. Docs cover both flows and OpenChamber's pairing behavior.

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
