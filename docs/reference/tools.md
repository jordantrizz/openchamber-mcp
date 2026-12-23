---
title: Tools reference
description: Every openchamber-mcp tool with its input fields, limits and one example call.
---

Every tool returns JSON as MCP text content, or an error message with
`isError: true`. Path inputs are resolved inside `PROJECTS_DIR`; `~` expands
to the home directory. Background jobs live in memory only and are lost when
the server restarts.

## health

Check the server environment and MCP version: the projects folder, `git`, `gh`, the OpenCode
server and the effective configuration with every secret shown as `set` or
`unset`. It only probes reachability and auth existence; where `gh` is missing
it reports `gh.ok: false`.

Input: none.

```json
{}
```

## project_clone

Clone one git repository (`owner/repo` or a full URL under `GIT_BASE_URL`) into
a folder inside `PROJECTS_DIR` and return its path, remote, branch and commit.
Existing folders are refused and never overwritten.

| Field | Type | Required | Description |
|---|---|---|---|
| `repo` | string | yes | `owner/repo` or a full repository URL |
| `dest` | string | no | destination subfolder inside `PROJECTS_DIR` |
| `name` | string | no | folder name instead of the repo name |
| `branch` | string | no | branch to check out |
| `depth` | integer 1..1000 | no | shallow clone depth |

```json
{"repo": "https://github.com/acme/app", "dest": "~/projects"}
```

## org_clone

Start a background job that clones every matching repository of a GitHub org
or user into a folder inside `PROJECTS_DIR`. It returns a `job_id` and `dest`
immediately; poll `job_status` for `cloned`, `skipped` and `failed`. Existing
folders are skipped, and at most three repositories clone at once.

| Field | Type | Required | Description |
|---|---|---|---|
| `owner` | string | yes | GitHub org or user name |
| `dest` | string | yes | destination subfolder inside `PROJECTS_DIR` |
| `includeForks` | boolean | no | include forked repositories (default `false`) |
| `includeArchived` | boolean | no | include archived repositories (default `false`) |
| `match` | string | no | name glob with `*` and `?`, case-insensitive |
| `limit` | integer 1..5000 | no | maximum number of repos to list |
| `depth` | integer 1..1000 | no | shallow clone depth |

```json
{"owner": "acme", "dest": "~/projects/acme-audit"}
```

## org_audit

Start a background job that clones every matching repository of an owner into
a folder inside `PROJECTS_DIR`, then creates an OpenCode session there with the
prompt. The session title defaults to `Audit <owner>`. It returns a `job_id`
and `dest` immediately; the job result carries the clone summary, `sessionId`
and directory. The session starts even when some or all clones fail, as long
as the destination folder exists; existing folders are skipped.

| Field | Type | Required | Description |
|---|---|---|---|
| `owner` | string | yes | GitHub org or user name |
| `dest` | string | yes | destination subfolder inside `PROJECTS_DIR` |
| `prompt` | string | yes | prompt for the audit session |
| `agent` | string | no | optional OpenCode agent |
| `model` | string | no | optional model as `provider/model` |
| `title` | string | no | optional session title |
| `includeForks` | boolean | no | include forked repositories (default `false`) |
| `includeArchived` | boolean | no | include archived repositories (default `false`) |
| `match` | string | no | name glob with `*` and `?`, case-insensitive |
| `limit` | integer 1..5000 | no | maximum number of repos to list |
| `depth` | integer 1..1000 | no | shallow clone depth |

```json
{"owner": "acme", "dest": "~/projects/acme-audit", "prompt": "Audit these repos for security issues."}
```

## project_start

Clone one git repository into a folder inside `PROJECTS_DIR`, create an
OpenCode session there with the prompt, and return the path, remote, branch,
commit and `sessionId` in one call. If the clone succeeds but the session
fails, the error names the cloned path and the clone is left in place.

| Field | Type | Required | Description |
|---|---|---|---|
| `repo` | string | yes | `owner/repo` or a full repository URL |
| `prompt` | string | yes | prompt for the new session |
| `dest` | string | no | destination subfolder inside `PROJECTS_DIR` |
| `name` | string | no | folder name instead of the repo name |
| `branch` | string | no | branch to check out |
| `depth` | integer 1..1000 | no | shallow clone depth |
| `agent` | string | no | optional OpenCode agent |
| `model` | string | no | optional model as `provider/model` |
| `title` | string | no | optional session title |

```json
{"repo": "acme/app", "prompt": "Explain this codebase."}
```

## job_status

Return the current state, progress, result or error of a background job by its
job id. An unknown job id is an error.

| Field | Type | Required | Description |
|---|---|---|---|
| `job_id` | string | yes | job id returned by a background tool |

```json
{"job_id": "job_0123456789ab"}
```

## job_list

List background jobs newest first with their state, timestamps and progress,
without results.

Input: none.

```json
{}
```

## project_list

List git checkouts under `PROJECTS_DIR` to depth 2 (stopping at folders that
contain `.git`) with their origin remote, branch and dirty state. It does not
follow symlinks and never descends past a checkout.

| Field | Type | Required | Description |
|---|---|---|---|
| `dest` | string | no | subfolder inside `PROJECTS_DIR` to list |

```json
{"dest": "audit"}
```

## project_pull

Run `git pull --ff-only` in one checkout, or in every direct child folder that
holds `.git`. A failed or non-fast-forward pull is reported for that repository
only and does not stop the others.

| Field | Type | Required | Description |
|---|---|---|---|
| `path` | string | yes | checkout folder or parent folder of checkouts inside `PROJECTS_DIR` |

```json
{"path": "acme-audit"}
```

## session_create

Create an OpenCode session in an existing folder inside `PROJECTS_DIR`, or
create a managed git worktree from that repository folder and start the session
in the worktree. Optionally send a first prompt without waiting, and register
the folder with OpenChamber when `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are
configured. Registration is reported but never prevents the session.

| Field | Type | Required | Description |
|---|---|---|---|
| `directory` | string | yes | existing folder inside `PROJECTS_DIR`; with `worktree`, the repository folder |
| `title` | string | no | optional session title |
| `agent` | string | no | optional OpenCode agent |
| `model` | string | no | optional model as `provider/model` |
| `prompt` | string | no | optional first prompt, sent without waiting, only after the session exists in the folder or worktree |
| `lead` | boolean | no | write OpenChamber's internal lead marker on create |
| `worktree` | object | no | create a managed worktree and start the session in it (requires OpenChamber) |
| `worktree.name` | string | yes with `worktree` | safe folder name: letters, digits, `.`, `_`, `-`; no separators or `.`/`..` |
| `worktree.branch` | string | no | new local branch name; defaults to `openchamber/<name>` |

```json
{"directory": "~/projects/acme-audit", "title": "Audit", "prompt": "Audit these repos for security issues."}
```

```json
{"directory": "~/projects/acme-repo", "worktree": {"name": "fix-login", "branch": "feat/fix-login"}, "title": "Fix login", "prompt": "Inspect the login flow."}
```

Without `worktree`, the result is unchanged: `sessionId`, `directory`,
`prompted`, optional `agent`/`model` returned by OpenCode and an `openchamber`
registration status (`registered`, `not_configured`, `trust_required` or
`failed`). With `worktree`, `directory` is the new worktree path so the path
can be outside `PROJECTS_DIR`, the result also has
`worktree: {path, branch, baseCommit}`, and the session ID is `sessionId`.
The worktree path is accepted only through the narrow rule below; caller input
never chooses a worktree path.

Worktree rules and limits:

- `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are required for `worktree`; nothing
  is created when either is missing.
- The base is the main checkout's current `HEAD` commit at creation time (no
  fetch and no switch to the default branch). `baseCommit` is the created
  worktree's `head`. Staged, unstaged and untracked changes stay untouched in
  the main checkout; creation is allowed while it is dirty.
- The repo folder must be a git repository whose top-level resolves inside
  `PROJECTS_DIR`. Not a git repository, an empty repository, invalid names or
  branches, and an existing name or branch return a tool error before creating
  anything.
- `agent` and `model` are validated against the new worktree. `title`, `lead`,
  `agent` and `model` are sent on session creation; `prompt` is sent once,
  only after OpenCode returns a session whose directory matches the worktree.
- If session creation, validation or the prompt fails after the worktree was
  created, the error names the worktree path, branch, base commit (and session
  ID when one exists) and states that the worktree was left in place. The
  server never deletes or rolls back a worktree automatically.
- The path exception for worktrees is narrow: `resolveInside(PROJECTS_DIR, ...)`
  is never relaxed, caller-supplied paths outside `PROJECTS_DIR` are still
  refused, and only a path reported by the configured server for that project
  (and listed by its worktree API) is passed to OpenCode/OpenChamber. The helper
  in `src/paths.ts` does not stat or traverse that path locally.

See [How OpenChamber lists projects](../openchamber.md) for the worktree API and
path rules.

## session_prompt

Send a prompt to an existing OpenCode session. Without `wait` it returns
`sessionId` and `sent: true`. With `wait: true` it starts an in-memory
`session_wait` job that polls status until idle or error and returns
`sessionId` and `job_id`; the job result has the state and the last three
trimmed messages. A timeout fails the job without aborting the session.

| Field | Type | Required | Description |
|---|---|---|---|
| `sessionId` | string | yes | OpenCode session id |
| `prompt` | string | yes | prompt text to send |
| `wait` | boolean | no | start a job that waits for idle/error (default `false`) |
| `timeoutSec` | integer 5..3600 | no | job timeout in seconds (default `600`) |

```json
{"sessionId": "ses_abc123", "prompt": "Summarize the open issues.", "wait": true, "timeoutSec": 300}
```

## session_status

Return the status (`idle`, `busy`, `error` or `unknown`) of one OpenCode
session by `sessionId`, or of every session in a folder inside `PROJECTS_DIR`
by `directory`. Pass exactly one of the two fields.

| Field | Type | Required | Description |
|---|---|---|---|
| `sessionId` | string | no | OpenCode session id |
| `directory` | string | no | folder inside `PROJECTS_DIR` |

```json
{"sessionId": "ses_abc123"}
```

```json
{"directory": "~/projects/acme-audit"}
```

## session_messages

Return the most recent messages from an OpenCode session, oldest to newest,
trimmed to fit a client's context: it keeps the last `limit` messages, cuts long
text and tool outputs to 2000 characters and caps the total JSON size at 20000
characters. `omitted` counts the older messages left out of what was read. It is
a lower bound: only `limit + 1` messages are read, so `omitted > 0` means older
messages exist, not how many. `truncated` is true when any message was left out
or cut.

| Field | Type | Required | Description |
|---|---|---|---|
| `sessionId` | string | yes | OpenCode session id |
| `limit` | integer 1..50 | no | number of recent messages (default `10`) |
| `includeIdle` | boolean | no | include idle markers (default `false`) |
| `includeReasoning` | boolean | no | include reasoning parts (default `false`) |
| `includeTools` | boolean | no | include tool parts (default `true`) |

```json
{"sessionId": "ses_abc123", "limit": 10}
```


## agent_list and model_list

List visible agents or chat models for a folder. `agent_list` omits hidden agents.
`model_list` takes an optional case-insensitive `filter`, a `limit` of 1..50
(default 20), and reports the default model. `session_create` checks supplied
agent and model names against these lists when the list request succeeds.

## session_message

Read one message by `sessionId` and `messageId`, one part at a time. `part`
defaults to the last non-empty text part, `offset` to 0 (Unicode characters), and
`limit` to 4000 (maximum 20000). The page returns `content` and `nextOffset`;
null means the part is finished. There is no whole-message cap.

## session_abort

Interrupt a running OpenCode session. It stops the agent only if it is running
in the OpenCode server process; it does not delete the session.

| Field | Type | Required | Description |
|---|---|---|---|
| `sessionId` | string | yes | OpenCode session id |

```json
{"sessionId": "ses_abc123"}
```

## session_list

List OpenCode sessions, optionally filtered to one folder inside `PROJECTS_DIR`
with an exact directory match. The OpenCode server returns its default page of
sessions.

| Field | Type | Required | Description |
|---|---|---|---|
| `directory` | string | no | optional folder inside `PROJECTS_DIR` |

```json
{"directory": "~/projects/acme-audit"}
```

The HTTP routes behind the session tools are in the
[OpenCode HTTP API reference](../opencode-api.md).
