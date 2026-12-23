# AGENTS.md

Instructions for coding agents working in this repo.

## Start here
1. Read `README.md` (what the server does) and `PLAN.md` (decisions, phases, done criteria).
2. Do **Step 0** in `PLAN.md` first: fetch the real OpenCode API spec from the running server and write it up. Don't write the OpenCode client from memory.
3. Work one phase at a time. At the end of each phase: tests pass, README updated, one commit.

## Build and test
```bash
npm install
npm run build      # tsc -> dist/
npm test           # node --test, no network access
```

Tests compile to build-test/ (gitignored) via tsconfig.test.json; dist/ is the build output.

## Rules
- TypeScript, strict mode, ES modules. Keep dependencies minimal: `@modelcontextprotocol/sdk` and `zod`; no others without a good reason written in the PR or commit.
- Run `git` and `gh` with `execFile` and argument arrays. Never build a shell command string from user input.
- Every filesystem path goes through `src/paths.ts` and must stay inside `PROJECTS_DIR`. Never delete or overwrite an existing folder. Narrow exception: a managed worktree path reported by the configured server for a main checkout inside `PROJECTS_DIR` may be accepted only through `resolveReportedWorktree()`; caller input never enters that helper and it does not stat or traverse the worktree path.
- src/paths.ts: resolveInside() for every input path, assertAbsent() before creating a folder, safeName() for folder names.
- Never log, print or return `GH_TOKEN`, OpenCode passwords or tokens. Strip credentials from remote URLs in any output.
- Tests use a temp `PROJECTS_DIR` and local bare git repos as remotes, and a fake OpenCode HTTP server. No real network calls in tests.
- Tool descriptions are part of the product: say what the tool does, its limits, and give one example input.
- This repo is public. Never commit hostnames, internal URLs, tokens, client names or real org names other than examples like `acme`.
- Commit messages: short imperative summary line, then why.
- `dist/` is committed; after any `src/` change run `npm run build` and commit `dist/` with it; `npm run build:check` must pass.
- Docker: `docker-compose.yml` keeps `network_mode: host`, `MCP_HTTP_HOST: 127.0.0.1`, the same-path `PROJECTS_DIR` mount and no secret values; `test/docker.test.ts` guards this. Agents do not build, pull or start images or containers here unless the user asks; `docker compose --env-file .env.example config` is the allowed check.
- `control.sh` is the canonical copy from the `lmt-skills-docker-control-sh` skill; do not hand-edit it, re-copy it from the skill when it changes.
- Docs site: content lives in `docs/` served at `/` by the Docusaurus 3 site in `website/` (`docs.path: '../docs'`); every page needs `title` and `description` front matter and one explicit `website/sidebars.ts` entry, links inside docs are relative with extensions (never slash-leading), `README.md` stays at most 90 lines with its `docs-index` marker block, and checks are `cd website && npm ci && npm run typecheck && npm run build` plus `bash scripts/check-docs-site.sh --site website --repo-root . --docs docs` (contract: `docs/contributing/docs-site.md`).
