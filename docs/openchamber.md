# How OpenChamber lists projects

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
  token can be used. The sidecar UI password comes from OpenChamber's own
  configuration/run state, not from OpenCode's basic-auth password.

## What openchamber-mcp must do

After creating a session in a folder, openchamber-mcp should register the folder
with OpenChamber when OpenChamber configuration is available:

1. If an OpenChamber URL and credentials are configured (for example
   `OPENCHAMBER_URL` plus a UI password or client token), authenticate to
   OpenChamber and call
   `POST {OPENCHAMBER_URL}/api/projects/session-directory` with
   `{"sessionId": "<new session id>", "directory": "<folder>"}`.
2. If OpenChamber is not configured or the call is not possible, the session
   still exists in OpenCode and the folder appears in OpenCode's
   `GET {OPENCODE_URL}/api/project`; report that OpenChamber registration was not
   performed so the user can add the folder in the OpenChamber UI.
3. Handle OpenChamber's `403` trust response (`opencode_trust_required`) by
   reporting that the folder needs to be trusted in OpenChamber before it can be
   registered, rather than retrying blindly.

This becomes a task in `20261216-ocmcp-3-sessions` when Phase 3 (sessions) is
implemented.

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
