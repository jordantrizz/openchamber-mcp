---
title: Plan (executed 2026-12-16)
description: The original product plan and decisions for openchamber-mcp, kept as a record after the phases were implemented.
---

The repository's root `PLAN.md` is the source; this copy is kept in History
because the plan was executed and verified on 2026-12-16.

## Goal

One MCP server that can:
1. Get code onto the OpenCode host: clone a repo, or every repo in a GitHub org, into a folder under a safe base folder.
2. Create and drive OpenCode sessions in those folders over OpenCode's HTTP API, so they appear in OpenChamber.

The two motivating requests:
- "Clone `https://github.com/acme/app` into `~/projects`" becomes `~/projects/app`.
- "Create `~/projects/acme-audit`, clone every repo in the acme org into it, and start a session to audit them."

## Decisions

| Topic | Decision |
|---|---|
| Language | TypeScript on Node 20+, `@modelcontextprotocol/sdk`, `zod` for input schemas. |
| Transports | stdio (default) and Streamable HTTP (with a required bearer token). |
| Git | Shell out to `git` and `gh` with argument arrays (`execFile`, never a shell string). Use `GH_TOKEN` from env; never log it or return it. |
| OpenCode | Talk to the OpenCode server's HTTP API, not the CLI. Every call names its folder; one server handles many project folders. |
| Safety | Every path is resolved and must stay inside `PROJECTS_DIR` (no `..`, no symlink escape). An optional `ALLOWED_OWNERS` list restricts which GitHub owners can be cloned. Never overwrite or delete an existing folder: report it and stop. |
| Long work | Org clones and waiting on a session run as jobs: the tool returns a `job_id` straight away, and `job_status` reports progress. Short calls just return. |

## Step 0: check the OpenCode API before writing client code

OpenCode has two API generations with different routes, e.g. `POST /session` with a `directory` query or `x-opencode-directory` header in v1, and `POST /api/session` with a `location.directory` body in v2. Don't guess:

1. Fetch the OpenAPI spec from the running server: `GET {OPENCODE_URL}/doc`.
2. Save it as `docs/opencode-openapi.json` and write `docs/opencode-api.md` with the exact routes used for: create session, list sessions, send prompt, session status, messages, abort, and how the folder is passed.
3. Build `src/opencode/client.ts` from that, behind an interface, so either API generation can be supported.

Also confirm how OpenChamber lists projects: create a session in a new folder and check that the folder appears in OpenChamber's project list. If it doesn't, find what OpenChamber needs (its own API, or a config entry) and write it down in `docs/openchamber.md`.

## Phases

### Phase 1: skeleton and git tools

- Project setup: `package.json` (type module, `bin`), `tsconfig.json`, `src/index.ts`, `src/config.ts`, `src/paths.ts` (safe path resolution).
- Tools: `health`, `project_clone`, `project_list`, `project_pull`.
- `project_clone` input: `{repo: url | "owner/repo", dest?: subfolder, name?: string, branch?: string, depth?: number}`. Output: `{path, remote, branch, commit}`.
- Tests with a temp `PROJECTS_DIR` and a local bare repo as the remote (no network in tests).

### Phase 2: org clone

- `org_clone` input: `{owner, dest, includeForks=false, includeArchived=false, match?: glob, limit?: number, depth?: number}`.
- List with `gh repo list <owner> --json name,url,isFork,isArchived --limit N`, or the GitHub REST API with `GH_TOKEN`.
- Runs as a job. Clones a few repos at a time (small concurrency, e.g. 3). Skips folders that already exist. Returns `{cloned[], skipped[], failed[{repo, error}]}`.
- `job_status`, `job_list` tools.

### Phase 3: sessions

- `session_create {directory, title?, agent?, model?, prompt?}`: creates the session in that folder and sends the first prompt if given. Returns the session id.
- `session_prompt {sessionId, prompt, wait?, timeoutSec?}`, `session_status`, `session_messages {sessionId, limit?}`, `session_abort`, `session_list {directory?}`.
- Message output is trimmed (last N messages, long tool outputs cut) so results fit in a client's context.

### Phase 4: combined flows

- `org_audit {owner, dest, prompt, agent?}`: org clone, then a session in `dest` with the prompt. Convenience only; it calls the same internals.
- `project_start {repo, prompt, agent?}`: clone, then a session.

### Phase 5: packaging

- README usage for Claude Desktop/Code, OpenCode itself, and MCPHub (stdio), plus Streamable HTTP.
- `npx -y github:jordantrizz/openchamber-mcp` works with built `dist/` committed, or publish to npm.
- A systemd unit example for HTTP mode.

## Done when

- From an MCP client: "clone `https://github.com/<owner>/<repo>` into `~/projects`" makes `~/projects/<repo>` with a working git checkout.
- "Clone every repo in `<org>` into `~/projects/<org>-audit` and start an audit session" clones the repos, creates the session, and the folder and session are visible in OpenChamber.
- Paths outside `PROJECTS_DIR`, owners outside `ALLOWED_OWNERS`, and existing folders are refused with a clear message.
- `npm test` passes without network access.

Done when: verified 2026-12-16; see the repository README and tool reference.

## Open questions

- License (MIT?). There's no license file yet.
- Does OpenChamber pick up a folder as a project automatically once a session exists there? (Step 0 answers this.) Answered in the OpenChamber projects reference.
- Should the server also support other forges (Gitea, GitLab) later? Plan for it in the interface, don't build it now.
