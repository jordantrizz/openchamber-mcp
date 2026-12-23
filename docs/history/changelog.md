---
title: Changelog
description: Release history of openchamber-mcp summarized from the repository CHANGELOG.
---

The full release notes are the repository's
[`CHANGELOG.md`](https://github.com/jordantrizz/openchamber-mcp/blob/main/CHANGELOG.md).

## 0.3.1 - 2026-12-23

- Added the Docusaurus 3 documentation site under `website/` with content in
  `docs/`, local search, an explicit sidebar, the docs checker script and a
  GitHub Pages workflow; slimmed `README.md` to a docs index.
- Added one-time startup checks logged to stderr for the projects folder,
  OpenCode, GitHub auth, OpenChamber, owner allow-list and HTTP token, with
  `STARTUP_CHECKS=off` to disable them.
- Renamed the Docker Compose file to `docker-compose.yml` so `control.sh` and
  `docker compose` both find it.
- Fixed `.env.example` so `./control.sh setup` generates only `MCP_HTTP_TOKEN`
  and leaves real credentials for the operator to supply.

## 0.3.0 - 2026-12-17

- Added `control.sh`, the Docker operations script copied from the
  `lmt-skills-docker-control-sh` skill; the Compose file builds from
  `${CONTROL_CODE_DIR:-.}` for split installs and runtime files are ignored.
- Known limitation: `control.sh` shifts `APP_PORT` for worktree instances, but
  the Compose stack listens on `MCP_HTTP_PORT`, so run one instance per host.

## 0.2.0 - 2026-12-16

- Added the Docker deployment files, `.env.example`, the healthcheck script
  and offline static checks. The image has not been built or run yet.
- `npm run build:check` now fails on new untracked and stale files in `dist/`.

## 0.1.0 - 2026-12-16

First release: MCP server for OpenChamber and OpenCode with stdio and
Streamable HTTP transports, git and org-clone tools, background jobs, session
tools, combined flows, committed `dist/`, usage docs and an offline test suite.
