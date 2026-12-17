# openchamber-mcp

An MCP server that lets an AI assistant set up and drive coding work on an [OpenChamber](https://github.com/openchamber/openchamber) / [OpenCode](https://opencode.ai) server:

- **Clone a repository into a project folder**: `https://github.com/acme/app` → `~/projects/app`.
- **Clone a whole GitHub org into one folder**: every repo in `acme` → `~/projects/acme-audit/`.
- **Create a session in that folder and give it a first prompt**, so it shows up in OpenChamber ready to watch.
- **Talk to running sessions**: send prompts, check status, read messages, abort.

Example, from Claude or any MCP client: call `org_audit` with
`{"owner": "acme", "dest": "~/projects/acme-audit", "prompt": "Audit these repos for security issues."}`
to clone every repo in the `acme` GitHub org into `~/projects/acme-audit` and start a session there to audit them.

**Status:** usable; see PLAN.md for scope.

See docs/opencode-api.md for the OpenCode routes used, docs/openchamber.md for how projects appear in OpenChamber, and docs/docker.md for the Docker deployment.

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

## Tools

| Tool | Status | What it does |
|---|---|---|
| `project_clone` | available | Clone one repo (URL or `owner/repo`) into the base folder. Optional branch, depth, folder name. |
| `org_clone` | available | Start a job that clones every matching repo of a GitHub org or user into one folder, three at a time. Filters: skip forks or archived repos, a name pattern, a limit. Returns a `job_id`. |
| `org_audit` | available | Start a job that clones every matching repo of an org into a folder, then creates an OpenCode session there with the prompt (agent, model, title, and clone filters optional). The session starts even when some clones fail. Returns a `job_id`. |
| `project_start` | available | Clone one repo into a folder and create an OpenCode session there with the prompt in one call; returns `{ path, remote, branch, commit, sessionId }`. |
| `job_status` | available | State, progress and result (`cloned`, `skipped`, `failed`) of a background job. Jobs live in memory and are lost on restart. |
| `job_list` | available | List background jobs with their state and progress, without results. |
| `project_list` | available | List project folders under the base folder, with git remote, branch and dirty state. |
| `project_pull` | available | `git pull --ff-only` in a project (or every repo in an org folder). |
| `session_create` | available | Create an OpenCode session in a folder, with an optional title, agent, model and first prompt. Registers the folder with OpenChamber when `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are configured. |
| `session_prompt` | available | Send a prompt to an existing session. Optionally waits for it to finish as a background job (`job_id`). |
| `session_status` | available | Status of one session or all sessions in a folder. |
| `session_messages` | available | Recent messages from a session, trimmed to fit. |
| `session_abort` | available | Stop a running session. |
| `session_list` | available | Sessions for a folder or for everything. |
| `health` | available | Checks the OpenCode server, git, gh and the base folder. |

## Configuration

| Variable | Meaning |
|---|---|
| `OPENCODE_URL` | OpenCode server URL, e.g. `http://127.0.0.1:4096` |
| `OPENCODE_SERVER_USERNAME` / `OPENCODE_SERVER_PASSWORD` | Basic auth, if the server has it on |
| `OPENCODE_TOKEN` | Bearer token, if used instead |
| `OPENCODE_API` | OpenCode API generation: `v2` (default) or `v1` (not implemented) |
| `OPENCHAMBER_URL` / `OPENCHAMBER_TOKEN` | OpenChamber URL and client bearer token. When both are set, `session_create` registers the new session folder through `POST /api/projects/session-directory`. The token is never returned. |
| `PROJECTS_DIR` | Base folder for all clones. Default `~/projects`. Nothing is cloned outside it. |
| `GIT_BASE_URL` | Git host base URL for `owner/repo` inputs and clone URLs. Default `https://github.com`. |
| `GH_BIN` | Path or name of the `gh` executable. Default `gh`. |
| `GITHUB_API_URL` | Base URL of the GitHub REST API used when `gh` is missing. Default `https://api.github.com`. |
| `GIT_BIN` | Path or name of the `git` executable. Default `git`. |
| `GH_TOKEN` | GitHub token for private repos and org listing. Stays on the host and is never returned by a tool. |
| `ALLOWED_OWNERS` | Comma-separated GitHub orgs/users that may be cloned. Empty means any. |
| `MCP_TRANSPORT` | `stdio` (default) or `http` |
| `MCP_HTTP_HOST` | HTTP listen address for HTTP mode. Default `127.0.0.1`. |
| `MCP_HTTP_PORT` / `MCP_HTTP_TOKEN` | Port and required bearer token for HTTP mode |

## Usage

No build step is needed: install the package directly from GitHub with
`npx -y github:jordantrizz/openchamber-mcp` (the built `dist/` is committed).
Replace placeholders such as `<token>`, `<opencode-url>`, `<opencode-password>`
and `acme` with your values. Every tool in the table above is available to any
client configured below.

Example request, from Claude or any MCP client: "Clone every repo in `acme` into
`~/projects/acme-audit` and start an audit session." That is the `org_audit` call:

```json
{"owner": "acme", "dest": "acme-audit", "prompt": "Audit these repos for security issues."}
```

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "openchamber": {
      "command": "npx",
      "args": ["-y", "github:jordantrizz/openchamber-mcp"],
      "env": {
        "OPENCODE_URL": "<opencode-url>",
        "OPENCODE_SERVER_PASSWORD": "<opencode-password>",
        "PROJECTS_DIR": "~/projects",
        "ALLOWED_OWNERS": "acme"
      }
    }
  }
}
```

Restart Claude Desktop after saving. The server runs over stdio on the same
machine as OpenCode.

### Claude Code

Add the server with the CLI:

```bash
claude mcp add openchamber --env OPENCODE_URL=<opencode-url> --env OPENCODE_SERVER_PASSWORD=<opencode-password> --env PROJECTS_DIR=~/projects -- npx -y github:jordantrizz/openchamber-mcp
```

### OpenCode

OpenCode V2 keeps local MCP servers under `mcp.servers` in `opencode.jsonc` (or
`opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "openchamber": {
        "type": "local",
        "command": ["npx", "-y", "github:jordantrizz/openchamber-mcp"],
        "environment": {
          "OPENCODE_URL": "<opencode-url>",
          "OPENCODE_SERVER_PASSWORD": "{env:OPENCODE_SERVER_PASSWORD}",
          "PROJECTS_DIR": "~/projects",
          "ALLOWED_OWNERS": "acme"
        }
      }
    }
  }
}
```

`{env:NAME}` is OpenCode's environment substitution; keep secrets in the
environment rather than in the file. OpenCode reloads config changes without a
restart.

### MCPHub

Add a stdio entry to `mcp_settings.json`:

```json
{
  "mcpServers": {
    "openchamber": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:jordantrizz/openchamber-mcp"],
      "env": {
        "OPENCODE_URL": "<opencode-url>",
        "OPENCODE_SERVER_PASSWORD": "${OPENCODE_SERVER_PASSWORD}",
        "PROJECTS_DIR": "~/projects",
        "ALLOWED_OWNERS": "acme"
      }
    }
  }
}
```

MCPHub expands `${NAME}` from its process environment.

### Streamable HTTP

Run the server as a local HTTP service:

```bash
MCP_TRANSPORT=http MCP_HTTP_TOKEN=<token> npx -y github:jordantrizz/openchamber-mcp
```

The MCP endpoint is `http://127.0.0.1:3333/mcp` (override with
`MCP_HTTP_HOST` / `MCP_HTTP_PORT`). Every request must send the header
`Authorization: Bearer <token>`; requests without it get `401 Unauthorized`.
For a persistent user service, copy `examples/openchamber-mcp.service` to
`~/.config/systemd/user/`, create `~/.config/openchamber-mcp/env` with the keys
named in the unit, and run:

```bash
systemctl --user enable --now openchamber-mcp
```

### Docker

Runs HTTP mode in a container on the same host with host networking and `127.0.0.1` only.
Copy `.env.example` to `.env`, fill it in, then run `docker compose up -d`; see [docs/docker.md](docs/docker.md)
for every value, updates, logs and tunnel/proxy access.
The image has not been built or run by this project yet.

## Docker operations

`openchamber-mcp` runs as a Docker Compose stack (`compose.yaml`). Operate it through
`./control.sh`, generated by the `lmt-skills-docker-control-sh` skill. Do not
hand-write or fork the script: repo-specific commands belong in new `cmd_*`
functions and their case entries.

```sh
./control.sh create [dev|prod]             first-time setup: .env, secrets, start stack
./control.sh setup [--force] [dev|prod]    create/refresh .env, start stack
./control.sh start                         start the stack
./control.sh stop [--volumes]              stop and remove containers (+ volumes)
./control.sh restart                       restart containers (no rebuild)
./control.sh pull                          git pull --ff-only in the checkout
./control.sh build                         rebuild images + recreate (no git pull)
./control.sh rebuild                       git pull + rebuild images + recreate
./control.sh status                        show container + version status
./control.sh logs [service]                tail app log (default) or docker logs (service)
./control.sh tunnel quick                  expose app via trycloudflare (no account)
./control.sh tunnel setup                  one-time named tunnel provisioning via API
./control.sh tunnel named                  run provisioned named tunnel
./control.sh tunnel url                    print current remote URL
./control.sh tunnel status                 show tunnel process state
./control.sh tunnel stop                   stop project's cloudflared
./control.sh reset [--yes]                 DESTRUCTIVE wipe + fresh setup
./control.sh docker worktree <path> [--up|--down|--status]
                                           temporary instance from a worktree
./control.sh help                          show this help
```

In a linked `git worktree` the script uses the worktree as its own install root
and namespaces the compose project (`openchamber-mcp-<worktree-id>`) and host port, so a
worktree stack never collides with the main one. `./control.sh docker worktree
<path> --up` provisions a throwaway instance for a worktree and `--down` removes
it again.

It auto-detects the framework, the compose files, the main service and the
empty secret-looking keys, so `.env` is the only per-host input. `pull` and
`build` are the two halves of `rebuild`, so either can run on its own. Put
host-specific changes in `docker-compose.override.yml`; a base compose file is
never overwritten. `./control.sh setup --force` and `./control.sh reset --yes`
never prompt, which is what an agent should use.

### Split install

When the host keeps configuration outside the checkout — a Git-tracked install
root holds `.env` and the compose files, and the application is re-cloned
underneath it — put `control.sh` in the install root as a symlink into the
checkout:

```sh
mkdir -p /opt/containers/openchamber-mcp && cd /opt/containers/openchamber-mcp
git clone https://github.com/jordantrizz/openchamber-mcp openchamber-mcp-git
ln -s openchamber-mcp-git/control.sh control.sh
./control.sh setup dev
```

`control.sh` resolves its own symlink, runs Compose from the install root and
reads source, Dockerfile and build args from `openchamber-mcp-git/`. Never commit
`openchamber-mcp-git/`: the script adds the ignore rule itself and refuses a checkout that
is already tracked.

Run `./control.sh help` for the live command surface.

## Security

- Every path is resolved and confined to `PROJECTS_DIR`; inputs with `..`, a
  symlink escape or an absolute path outside it are refused.
- `ALLOWED_OWNERS` restricts which GitHub owners can be cloned; leave it empty
  to allow any owner.
- Existing folders and repositories are never overwritten or deleted; a
  conflicting target is refused with a clear message.
- Tokens and passwords (`GH_TOKEN`, `OPENCODE_SERVER_PASSWORD`,
  `OPENCHAMBER_TOKEN`, `MCP_HTTP_TOKEN`) are never returned or logged.
- HTTP mode requires `MCP_HTTP_TOKEN` and binds to `127.0.0.1` by default; the
  example systemd unit also sets `NoNewPrivileges=yes`.

## Development

```bash
npm install
npm run build
npm test
```

## Support

If this is useful to you, you can [buy me a coffee](https://managingwp.io/support-coffee/).
