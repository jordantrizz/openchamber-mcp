---
title: Development
description: Build, test and check openchamber-mcp from source, including the offline test suite and the code conventions.
---

## Requirements

- Node.js 20 or newer and npm.
- `git`, and optionally `gh`, for the tools that clone and list repositories.
- Docker is not required for tests; the Docker files are checked statically.

## Build and test

```bash
npm install
npm run build
npm test
npm run build:check
```

- `npm run build` compiles `src/` to `dist/` with TypeScript and keeps
  `dist/index.js` executable.
- `npm test` compiles the tests to `build-test/` (gitignored) and runs
  `node --test`. The suite makes no network calls: it uses a temporary
  `PROJECTS_DIR`, local bare git repositories as remotes and a fake OpenCode
  HTTP server.
- `npm run build:check` deletes and rebuilds `dist/` and fails if the working
  tree has new, stale or untracked files under `dist/`. Run it after any source
  change.

`dist/` is committed so `npx -y github:jordantrizz/openchamber-mcp` works with
no build step and no devDependencies. After any change in `src/`, run
`npm run build` and commit `dist/` with it.

## Layout

| Path | Contents |
|---|---|
| `src/` | MCP server, configuration, git/GitHub helpers, jobs and OpenCode client |
| `src/tools/` | One file per registered MCP tool |
| `test/` | Offline tests, including `test/docker.test.ts` static Compose checks |
| `scripts/` | `call-tool.mjs` acceptance helper, `healthcheck.mjs`, docs checker |
| `examples/` | The systemd user unit example |
| `docs/` | The docs site content, including `opencode-openapi.json` |
| `website/` | The Docusaurus 3 site config, sidebar and styles |

## Conventions

- TypeScript in strict mode, ES modules. Keep dependencies minimal:
  `@modelcontextprotocol/sdk` and `zod`; add another only for a clear reason.
- Run `git` and `gh` with `execFile` and argument arrays, never a shell command
  string built from input.
- Every filesystem path goes through `src/paths.ts` and must stay inside
  `PROJECTS_DIR`. Narrow exception: a managed worktree path reported by the
  configured OpenChamber server for a main checkout inside `PROJECTS_DIR` may
  be accepted only through `resolveReportedWorktree()`; caller input never
  enters that helper and it does not stat or traverse the worktree path.
- Never log, print or return `GH_TOKEN`, OpenCode passwords or tokens, or
  OpenChamber tokens; strip credentials from remote URLs in output.
- Tests must stay offline.
- This repository is public: do not commit hostnames, internal URLs, tokens,
  client names or real org names other than examples like `acme`.
- Commit messages use a short imperative summary line, then a why line.
- `docker-compose.yml` keeps `network_mode: host`, `MCP_HTTP_HOST: 127.0.0.1`,
  the same-path `PROJECTS_DIR` mount and no secret values. Do not build, pull
  or start images or containers unless the user asks;
  `docker compose --env-file .env.example config` is the allowed static check.
- `control.sh` is the canonical copy from the `lmt-skills-docker-control-sh`
  skill; do not hand-edit it, re-copy it from the skill when it changes.

See [Building and checking the docs site](./docs-site.md) and
[Releasing](./releasing.md).
