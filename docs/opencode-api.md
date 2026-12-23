---
title: OpenCode HTTP API (v2)
description: The OpenCode v2 HTTP routes used by openchamber-mcp, verified against a live OpenCode 2.5.1 server.
slug: /reference/opencode-api
---

Routes confirmed against a live OpenCode 2.5.1 server on 2026-12-16 and the
captured spec in [`opencode-openapi.json`](https://github.com/jordantrizz/openchamber-mcp/blob/main/docs/opencode-openapi.json). All examples use
placeholders: `{OPENCODE_URL}`, `ses_…`, `msg_…`, `/path/to/project`.

## Server and auth

- Base URL: `{OPENCODE_URL}` (for example `http://127.0.0.1:4096`).
- Authentication: HTTP Basic auth when the server has it enabled. Username is
  `${OPENCODE_SERVER_USERNAME:-opencode}`, password is `${OPENCODE_SERVER_PASSWORD}`.
  Pass it inline; never log or persist the password.
- Without credentials a protected route returns `401` with
  `{"_tag":"UnauthorizedError","message":"Authentication required"}`. With valid
  credentials `GET /api/session` returns `200`.
- All API routes used here live under `/api/…` (the v2 generation) and speak JSON.

```bash
curl -s -u "${OPENCODE_SERVER_USERNAME:-opencode}:$OPENCODE_SERVER_PASSWORD" \
  "{OPENCODE_URL}/api/session?limit=1"
```

Verified: live call against OpenCode 2.5.1 (401 without auth, 200 with auth).

## Spec route

- `GET {OPENCODE_URL}/openapi.json` returns `application/json` (OpenAPI 3.1.0,
  171 paths) behind the same basic auth.
- `GET {OPENCODE_URL}/doc` also answers `200`, but with the web UI's HTML
  (`text/html`), not JSON, on this server.
- The committed copy has the top-level `servers` block removed and keys sorted, so
  it carries no host address.

```bash
curl -s -u "${OPENCODE_SERVER_USERNAME:-opencode}:$OPENCODE_SERVER_PASSWORD" \
  "{OPENCODE_URL}/openapi.json" \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); d.pop("servers",None); json.dump(d,sys.stdout,indent=2,sort_keys=True)'
```

Verified: live call against OpenCode 2.5.1 (`/openapi.json` returned `application/json`).

## Folder (directory) passing

- **Create a session:** pass the folder in the request body as
  `{"location":{"directory":"/path/to/project"}}`. There is no `directory` query
  parameter on `POST /api/session`.
- **List sessions for a folder:** pass the exact absolute folder as the `directory`
  query parameter: `GET /api/session?directory=/path/to/project`. The match is exact;
  no `x-opencode-directory` header is needed.
- **Per-session routes** (prompt, status, messages, interrupt, delete) identify the
  folder through the session itself; no directory parameter is sent.
- The created session's `data.location.directory` echoes the folder. It must be an
  absolute path; a session created in a folder that is not yet a git repo still gets
  its own `projectID`.

Verified: live call against OpenCode 2.5.1 (body location on create, query filter on list).

## Health

- Cheapest authenticated GET that proves the server is up: `GET {OPENCODE_URL}/api/info`.
  It returns `200` with the server version, pid, URLs, paths and capabilities, and
  needs no session or project state.

```json
{
  "version": "2.5.1",
  "pid": 12345,
  "urls": ["http://127.0.0.1:4096"],
  "paths": {"tmp": "/tmp/opencode"},
  "capabilities": {"persistentPty": true}
}
```

The `health` tool should use `GET /api/info` (authenticated) as its server check.

Verified: live call against OpenCode 2.5.1 (200 with JSON body).

## Create session

`POST {OPENCODE_URL}/api/session`

Request body (`application/json`):

```json
{
  "location": {"directory": "/path/to/project"},
  "title": "ocmcp probe"
}
```

Optional fields in the spec: `agent`, `id`, `metadata`, `model`, `parentID`,
`permissions`. `location` is optional and defaults to the server's working directory.
`agent` is an `Agent.ID` string. `model` is a `Model.Ref`
`{"providerID": "…", "id": "…"}` (plus an optional `variant`). This is the only
place the v2 API accepts a session's agent or model; send them here.

Trimmed response (`200`):

```json
{
  "data": {
    "id": "ses_…",
    "projectID": "…",
    "cost": 0,
    "tokens": {"input": 0, "output": 0, "reasoning": 0, "cache": {"read": 0, "write": 0}},
    "time": {"created": 1797443594255, "updated": 1797443594255},
    "title": "ocmcp probe",
    "location": {"directory": "/path/to/project"}
  }
}
```

No `outcome` or `agent` is present until the session runs. Cleanup is
`DELETE {OPENCODE_URL}/api/session/{sessionID}` → `204` (also deletes child sessions;
`404` if already gone).

Verified: live call against OpenCode 2.5.1.

## List sessions

`GET {OPENCODE_URL}/api/session`

Query parameters:

- `limit` — maximum sessions returned (default 50).
- `order` — `asc` or `desc`.
- `directory` — exact absolute folder path to filter by.
- `search`, `parentID`, `archived`, `project`, `subpath`, `cursor` — optional filters
  and pagination from the spec.

Trimmed response (`200`):

```json
{
  "data": [
    {
      "id": "ses_…",
      "projectID": "…",
      "title": "ocmcp probe",
      "cost": 0,
      "tokens": {"input": 0, "output": 0, "reasoning": 0, "cache": {"read": 0, "write": 0}},
      "time": {"created": 1797443594255, "updated": 1797443594255},
      "location": {"directory": "/path/to/project"}
    }
  ],
  "cursor": {"previous": "…", "next": "…"}
}
```

With `directory=/path/to/project` the list contained only the matching probe
session; without it, other sessions were returned alongside it.

Verified: live call against OpenCode 2.5.1 (unfiltered and directory-filtered).

## Send prompt

`POST {OPENCODE_URL}/api/session/{sessionID}/prompt`

Request body (`application/json`):

```json
{"text": "Reply with the single word OK."}
```

Optional fields in the spec: `agents`, `delivery`, `files`, `id`, `metadata`,
`resume`, `skills`. Returns once the message is queued, not when the agent finishes.
The prompt body does not accept an `agent` or `model`: `agents` is an array of
`Prompt.AgentAttachment` @-mention records and does not change the session's own
agent. Choose the agent and model when creating the session (`POST /api/session`).

Trimmed response (`200`):

```json
{
  "data": {
    "id": "msg_…",
    "sessionID": "ses_…",
    "time": {"created": 1797443601410},
    "type": "user",
    "payload": {"text": "Reply with the single word OK."},
    "delivery": "steer"
  }
}
```

Verified: live call against OpenCode 2.5.1.

## Session status

Two ways to tell busy from idle:

- **Active map:** `GET {OPENCODE_URL}/api/session/active` returns the sessions whose
  agent is running right now. A session present in `data` with
  `{"type":"running"}` is busy; a session missing from `data` is idle.

```json
{"data": {"ses_…": {"type": "running"}}}
```

- **Session record:** `GET {OPENCODE_URL}/api/session/{sessionID}` carries
  `time.busy` and `time.idle` timestamps and an `outcome`
  (`succeeded|failed|interrupted`) once a turn has run. A running session reported
  `time.busy` during the prompt, and after interrupt had `outcome: "interrupted"`
  plus `time.idle`. The spec also documents
  `POST /api/experimental/session/{sessionID}/wait` (blocks until idle, returns
  `204`; marked experimental, may change).

Verified: live call against OpenCode 2.5.1 (session appeared in active during prompt, disappeared after interrupt).

## Messages

`GET {OPENCODE_URL}/api/session/{sessionID}/message`

Query parameters: `limit`, `order` (`asc|desc`), `type` (e.g. `user`, `assistant`,
`idle`, `system`), `cursor`.

`limit` is an integer 1..200; without it the server returns its default page
(50 observed). `order` applies to the first page only: `desc` gives the newest
messages first, `asc` the oldest. Do not combine `cursor` with `order`. This
server asks for `order=desc` and reverses the page to keep chronological order.

Trimmed response (`200`):

```json
{
  "data": [
    {
      "id": "msg_…",
      "time": {"created": 1797443601889},
      "type": "idle",
      "outcome": "interrupted"
    },
    {
      "id": "msg_…",
      "time": {"created": 1797443601803, "completed": 1797443601872},
      "type": "assistant",
      "agent": "build",
      "model": {"id": "deepseek-v4.1-flash", "providerID": "opencode-go"},
      "content": [],
      "finish": "error",
      "error": {"type": "aborted", "message": "Step interrupted"}
    },
    {
      "id": "msg_…",
      "time": {"created": 1797443601500},
      "text": "Reply with the single word OK.",
      "type": "user"
    }
  ],
  "cursor": {"previous": "…", "next": "…"}
}
```

The user message in the message list has `text` directly; the prompt response's
inbox item keeps it under `payload.text`. Messages still in the inbox are not
included in the list.

Verified: live call against OpenCode 2.5.1.

## Abort

`POST {OPENCODE_URL}/api/session/{sessionID}/interrupt`

Optional query parameter `resume=true|false`.

Trimmed response (`200`):

```json
{"interrupted": true}
```

It returned `{"interrupted":true}` once while the probe prompt was running (the
message list then showed an `assistant` message with error `aborted` followed by an
`idle` message with `outcome: "interrupted"`), and `{"interrupted":false}` when
called on the now-idle session. It stops the agent if it is running in this server
process.

Verified: live call against OpenCode 2.5.1 (running and idle).

## Location and worktrees

A project is resolved from a folder with `GET {OPENCODE_URL}/api/location`:

```bash
curl -s -u "${OPENCODE_SERVER_USERNAME:-opencode}:$OPENCODE_SERVER_PASSWORD" \
  "{OPENCODE_URL}/api/location?location[directory]=/path/to/project"
```

Response (`200`, `Location.PublicInfo`):

```json
{
  "directory": "/path/to/project",
  "project": {
    "id": "proj_…",
    "directory": "/path/to/project",
    "canonical": "/path/to/project"
  }
}
```

`project.id` is required by the worktree routes. The worktree routes are:

- `GET {OPENCODE_URL}/api/worktree?projectID=<id>` returns a bare JSON array
  (`Worktree.List`), not a `data` wrapper: `[{"directory": "/path/to/worktree", "strategy": "git"}]`.
  `strategy` is optional.
- `POST {OPENCODE_URL}/api/worktree` takes a `Worktree.CreateInput`: required
  `projectID`; optional `name`, `branch`, `from` and `directory` (all path fields
  are absolute paths in the spec). Success returns `200` `Worktree.Info` with only
  `{"directory": "/path/to/worktree"}`. Errors include `400`
  `{"_tag":"WorktreeError","name":"WorktreeError","data":{"message":"…","forceRequired":false}}`,
  `400 InvalidRequestError` and `404 ProjectNotFoundError`.
- `POST {OPENCODE_URL}/api/worktree/refresh` with `{"projectID":"…"}` returns `204`.
- `DELETE {OPENCODE_URL}/api/worktree` with `{"projectID","directory","force"}` removes a
  worktree and returns `204`.

`branch` is an existing reference, not a new branch name. In a probe on a disposable
repo, `{"projectID","name":"probe"}` created a detached HEAD at the main checkout's
`HEAD`; `branch: "main"` and `branch: "feature-x"` checked out detached HEADs at those
existing refs; a non-existent branch name failed with `400`
`fatal: invalid reference: <name>`. `from` is a directory path (`Worktree directory
unavailable: <ref>` when given a ref). The create response has no branch or head field,
so this route is not used to create named managed branches; OpenChamber's worktree
API does that (see [How OpenChamber lists projects](openchamber.md)).

Verified: live calls against OpenCode 2.5.1 on 2026-12-23 (`GET /api/location`, `GET
/api/worktree`, `POST /api/worktree` on a disposable local repo, and `DELETE
/api/worktree` after the probe). The OpenChamber worktree routes are source-verified
against installed OpenChamber 2.11.2, not live-probed in this session (no token was
configured).

## Errors

Errors are JSON objects with a `_tag` and `message`, with extra fields per type:

```json
{"_tag": "UnauthorizedError", "message": "Authentication required"}
{"_tag": "SessionNotFoundError", "sessionID": "ses_…", "message": "Session not found: ses_…"}
{"_tag": "InvalidRequestError", "message": "Expected a valid JSON body", "kind": "Payload"}
```

Observed status codes: `401` without auth; `404` for an unknown or deleted session;
`400` with `InvalidRequestError` for malformed JSON. The spec also lists `409`
`ConflictError` (for example reusing a message id in another session), `400`
`InvalidCursorError`, `502` `SkillLoadError`, `503` `ServiceUnavailableError`.

Verified: live call against OpenCode 2.5.1 (401, 404, 400 bodies captured).

## API generations

- This server exposes the **v2** generation under `/api/…`:
  `POST /api/session` with `location.directory` in the body, sessions under
  `/api/session/{sessionID}`, status via `GET /api/session/active`, messages via
  `GET /api/session/{sessionID}/message`, abort via
  `POST /api/session/{sessionID}/interrupt`.
- The **v1** routes PLAN.md mentions (`POST /session` with a `directory` query
  parameter or the `x-opencode-directory` header) are **not present on this
  server**: the spec has no `/session` paths outside `/api/…`.
- `src/opencode/client.ts` must be written against the v2 routes above behind an
  interface that can later accept a v1 implementation (different base path and
  folder passing), and should detect or report an unsupported server clearly.

Verified: live call against OpenCode 2.5.1 plus the captured OpenAPI spec.
