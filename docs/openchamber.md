---
title: How OpenChamber lists projects
description: Why a new session folder is not automatically an OpenChamber project, and how openchamber-mcp registers it through OpenChamber's API.
slug: /reference/openchamber-projects
---

## Answer

No. Creating a session in a new folder does not by itself add that folder to
OpenChamber's project list: OpenChamber keeps its own project registry in its
settings file, and OpenCode's project list is separate. To make the folder appear
as an OpenChamber project, register the session with OpenChamber's
`POST /api/projects/session-directory` route (or add the folder in the UI), which
adds the folder to that registry.

## How OpenChamber lists projects

OpenChamber's sidebar project list comes from its own settings document,
`settings.json` in its config directory. The `projects` array holds entries like
`{"id", "path", "label", "addedAt", "lastOpenedAt", ...}`, and its web UI reads
them through the settings API (`GET /api/config/settings`). It is not a view of
OpenCode's `GET /api/project` list:

- OpenCode's `GET /api/project` is the server's own project registry (derived from
  session folders). OpenChamber proxies that route at `GET {OPENCHAMBER_URL}/api/project`,
  but the sidebar project registry is `settings.json`'s `projects` array. In this
  check OpenChamber had 54 projects in `settings.json` while OpenCode's
  `/api/project` listed 148 projects.
- OpenChamber registers a session's folder into its `projects` registry through
  `POST {OPENCHAMBER_URL}/api/projects/session-directory` with body
  `{"sessionId": "ses_…", "directory": "/path/to/project"}`. It checks the
  folder's trust state (it can answer `403` with
  `{"code": "opencode_trust_required", "directory": "..."}`) and returns
  `{"project": {...}, "directory": "/path/to/project"}` on success. This is the
  route its own UI calls to adopt a session directory as a project.
- OpenChamber's HTTP API requires authentication: `POST {OPENCHAMBER_URL}/auth/session`
  with `{"password": "..."}` sets an `oc_ui_session` cookie, or a client bearer
  token can be used. Create one with `scripts/oc-generate-token.sh` (password
  mode, the default) or `scripts/oc-generate-token.sh --pair` (no password: runs
  the local `openchamber connect-url` CLI and redeems its single-use link). See
  the [Docker guide](./docker.md#openchamber-client-token). The sidecar UI
  password comes from OpenChamber's own configuration/run state, not from
  OpenCode's basic-auth password.

## What openchamber-mcp does

After creating a session in a folder, `session_create` calls
`registerSessionDirectory`. When `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are
both set it:

1. Sends `POST {OPENCHAMBER_URL}/api/projects/session-directory` with a bearer
   token and body `{"sessionId": "<new session id>", "directory": "<folder>"}`.
2. On success reports `status: "registered"` with the returned directory.
3. If OpenChamber is not configured, the session still exists in OpenCode and
   the folder appears in OpenCode's `GET {OPENCODE_URL}/api/project`; the
   result reports `status: "not_configured"` so the user can add the folder in
   the OpenChamber UI.
4. On OpenChamber's `403` trust response (`code: "opencode_trust_required"`)
   reports `status: "trust_required"` with the folder that needs to be trusted
   in OpenChamber before it can be registered, rather than retrying blindly.
5. Reports any other failure as `status: "failed"` with the HTTP status or a
   message with the token scrubbed; the session and any prompt are kept.

See [Configuration](./getting-started/configuration.md) for the two variables
and the [tool reference](./reference/tools.md) for the `session_create` result.

## Worktrees

OpenChamber exposes managed git worktrees through authenticated routes under
`/api/git/worktrees` (the existing client bearer token works; the token is never
printed or returned). These routes are richer than OpenCode's native
`POST /api/worktree`: they create a real branch, run the project's setup/bootstrap
and publish a worktree-topology event so the worktree appears in the UI.

All routes take the main checkout as `?directory=<absolute path>`.

- `GET {OPENCHAMBER_URL}/api/git/worktrees?directory=<main checkout>` returns an array
  of rows `{head, name, branch, path, prunable, title?, pinnedAt?, pinList?}`.
- `POST {OPENCHAMBER_URL}/api/git/worktrees/validate?directory=<main checkout>` with body
  `{mode: "new", worktreeName, branchName?, startRef?}` returns
  `{ok, errors: [{code, message}], resolved: {mode, localBranch}}`. Known error codes
  include `branch_exists`, `branch_in_use`, `start_ref_not_found` and
  `validation_failed`.
- `POST {OPENCHAMBER_URL}/api/git/worktrees/preview?directory=<main checkout>` with the
  same body returns `{name, branch, path}`. It suffixes a random suffix to `name` when
  the folder already exists, so a returned `name` different from the requested name
  means the requested folder name is taken.
- `POST {OPENCHAMBER_URL}/api/git/worktrees?directory=<main checkout>` creates the
  worktree and returns `{head, name, branch, path, directoryCreated, bootstrapStatus,
  branchCreated}` plus optional `sourceFetchFailed`/`sourceFetchReason`. With
  `mode: "new"` and no `branchName`, the default branch is `openchamber/<name>`. With
  no `startRef`, it starts from the main checkout's `HEAD`, does not fetch and does
  not copy uncommitted changes. It runs the project's setup/bootstrap and publishes
  the worktree change so OpenChamber's UI updates.
- A worktree creation error is returned as `{error, code?}` with a status (for example
  `branch_exists`); a missing directory query is `400`.

The `worktree` option on `session_create` uses validate, preview and create in that
order. It never calls a delete/remove route.

Verified from installed OpenChamber 2.11.2 server source (`lib/git/routes.js`,
`lib/git/worktree-creation.js`, `lib/git/service.js`); live probe skipped in this
session because `OPENCHAMBER_URL`/`OPENCHAMBER_TOKEN` were not configured. Route
shapes are exercised offline by the fake OpenChamber server in the tests.

## How this was checked

Placeholders: `{OPENCODE_URL}`, `{OPENCHAMBER_URL}`, `ses_…`, `/path/to/project`.

1. Created a temporary git folder under the projects base directory and created a
   session there through OpenCode:
   `POST {OPENCODE_URL}/api/session` with
   `{"location":{"directory":"/path/to/project"},"title":"ocmcp probe"}`.
2. Checked OpenCode's project list with
   `GET {OPENCODE_URL}/api/project` (basic auth): the new folder was present.
3. Checked OpenChamber's own registry in its config directory's `settings.json`
   (and `GET {OPENCHAMBER_URL}/api/config/settings` with the `oc_ui_session`
   cookie): the `projects` array did not contain the new folder. OpenChamber's
   proxied `GET {OPENCHAMBER_URL}/api/project` did contain it, because it proxies
   OpenCode's list.
4. Called `POST {OPENCHAMBER_URL}/api/projects/session-directory` with the session
   id and folder: HTTP `200`, returned the new project entry, and the folder then
   appeared in `settings.json`'s `projects` array.
5. Cleaned up by deleting the probe session (`DELETE {OPENCODE_URL}/api/session/{sessionID}`,
   HTTP `204`) and removing the probe folder. The project entry that OpenChamber
   added was left in place and reported.
