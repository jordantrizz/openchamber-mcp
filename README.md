# openchamber-mcp

An MCP server that lets an AI assistant set up and drive coding work on an [OpenChamber](https://github.com/openchamber/openchamber) / [OpenCode](https://opencode.ai) server:

- **Clone a repository into a project folder**: `https://github.com/acme/app` → `~/projects/app`.
- **Clone a whole GitHub org into one folder**: every repo in `acme` → `~/projects/acme-audit/`.
- **Create a session in that folder and give it a first prompt**, so it shows up in OpenChamber ready to watch.
- **Talk to running sessions**: send prompts, check status, read messages, abort.

Example, from Claude or any MCP client:

> Clone every repo in the `acme` GitHub org into `~/projects/acme-audit` and start a session there to audit them for security issues.

> **Status:** planning. Nothing is implemented yet. See [`PLAN.md`](PLAN.md).

## Why

Existing OpenCode MCP servers either wrap the `opencode` CLI (run a prompt, wait for output) or open a folder that already exists. None of them gets code onto the server. This one handles the git side (clone a repo or an org into a safe base folder) and then uses OpenCode's HTTP API to create and drive sessions, so the result appears in OpenChamber like any other project.

## How it works

```
MCP client (Claude, etc.)
   │  MCP (stdio or Streamable HTTP)
   ▼
openchamber-mcp   ── git / gh ──►  ~/projects/<name>  (on the same host)
   │  HTTP
   ▼
OpenCode server (opencode serve, or the one OpenChamber manages)
   ▲
OpenChamber UI
```

openchamber-mcp runs **on the same machine as the OpenCode server**, because cloned files must land where OpenCode can open them.

## Tools (planned)

| Tool | What it does |
|---|---|
| `project_clone` | Clone one repo (URL or `owner/repo`) into the base folder. Optional branch, depth, folder name. |
| `org_clone` | Clone every repo of a GitHub org or user into one folder. Filters: skip forks or archived repos, a name pattern, a limit. Reports cloned, skipped and failed repos. |
| `project_list` | List project folders under the base folder, with git remote, branch and dirty state. |
| `project_pull` | `git pull --ff-only` in a project (or every repo in an org folder). |
| `session_create` | Create an OpenCode session in a folder, with an optional title, agent, model and first prompt. |
| `session_prompt` | Send a prompt to an existing session. Optionally waits for it to finish. |
| `session_status` | Status of one session or all sessions in a folder. |
| `session_messages` | Recent messages from a session, trimmed to fit. |
| `session_abort` | Stop a running session. |
| `session_list` | Sessions for a folder or for everything. |
| `health` | Checks the OpenCode server, git, gh and the base folder. |

## Configuration (planned)

| Variable | Meaning |
|---|---|
| `OPENCODE_URL` | OpenCode server URL, e.g. `http://127.0.0.1:4096` |
| `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` | Basic auth, if the server has it on |
| `OPENCODE_TOKEN` | Bearer token, if used instead |
| `PROJECTS_DIR` | Base folder for all clones. Default `~/projects`. Nothing is cloned outside it. |
| `GH_TOKEN` | GitHub token for private repos and org listing. Stays on the host and is never returned by a tool. |
| `ALLOWED_OWNERS` | Comma-separated GitHub orgs/users that may be cloned. Empty means any. |
| `MCP_TRANSPORT` | `stdio` (default) or `http` |
| `MCP_HTTP_PORT` / `MCP_HTTP_TOKEN` | Port and required bearer token for HTTP mode |

## Support

If this is useful to you, you can [buy me a coffee](https://managingwp.io/support-coffee/).
