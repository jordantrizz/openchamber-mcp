# openchamber-mcp

An MCP server that clones repositories or whole GitHub orgs into a safe folder and creates and drives OpenCode sessions there, so the work appears in OpenChamber.

**Documentation:** https://jordantrizz.github.io/openchamber-mcp/

<!-- BEGIN docs-index -->
| Section | Link |
|---------|------|
| Getting started | https://jordantrizz.github.io/openchamber-mcp/getting-started/installation |
| Clients | https://jordantrizz.github.io/openchamber-mcp/getting-started/clients |
| Configuration | https://jordantrizz.github.io/openchamber-mcp/getting-started/configuration |
| Guides | https://jordantrizz.github.io/openchamber-mcp/guides/streamable-http |
| Docker | https://jordantrizz.github.io/openchamber-mcp/guides/docker |
| Docker operations | https://jordantrizz.github.io/openchamber-mcp/guides/docker-operations |
| Security | https://jordantrizz.github.io/openchamber-mcp/guides/security |
| Tools reference | https://jordantrizz.github.io/openchamber-mcp/reference/tools |
| OpenCode API | https://jordantrizz.github.io/openchamber-mcp/reference/opencode-api |
| OpenChamber projects | https://jordantrizz.github.io/openchamber-mcp/reference/openchamber-projects |
| Contributing | https://jordantrizz.github.io/openchamber-mcp/contributing/development |
| Docs site | https://jordantrizz.github.io/openchamber-mcp/contributing/docs-site |
| History | https://jordantrizz.github.io/openchamber-mcp/history/changelog |
<!-- END docs-index -->

## Quick start

Run the server on the same machine as OpenCode:

```bash
OPENCODE_URL=http://127.0.0.1:4096 \
OPENCODE_SERVER_PASSWORD=<opencode-password> \
PROJECTS_DIR=~/projects \
npx -y github:jordantrizz/openchamber-mcp
```

Add it to Claude Desktop, Claude Code, OpenCode or MCPHub with the examples in [Connect a client](https://jordantrizz.github.io/openchamber-mcp/getting-started/clients). The built `dist/` is committed, so no build step is needed.

For Streamable HTTP or a systemd user service:

```bash
MCP_TRANSPORT=http MCP_HTTP_TOKEN=<token> npx -y github:jordantrizz/openchamber-mcp
```

The MCP endpoint is `http://127.0.0.1:3333/mcp` and every request needs `Authorization: Bearer <token>`. See [Streamable HTTP and systemd](https://jordantrizz.github.io/openchamber-mcp/guides/streamable-http).

## What it does

- Clone a repository into a folder inside `PROJECTS_DIR`.
- Clone every matching repository of a GitHub org or user into one folder as a background job.
- Create OpenCode sessions in those folders and send prompts, check status, read recent messages or abort.
- Create a managed git worktree from a repo folder and start the session in it with `session_create` and `worktree: {name, branch?}` (requires OpenChamber).
- Register new folders with OpenChamber when `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` are set.

Every tool, its input and an example are in the [tools reference](https://jordantrizz.github.io/openchamber-mcp/reference/tools); every environment variable is in [Configuration](https://jordantrizz.github.io/openchamber-mcp/getting-started/configuration).

## Why three logins

The server talks to three separate services, so each login covers only its own API. It never logs or returns any of these secrets.

| Login | Environment variables | What uses it | Without it |
|---|---|---|---|
| OpenCode | `OPENCODE_URL`, plus `OPENCODE_SERVER_USERNAME` and `OPENCODE_SERVER_PASSWORD` or `OPENCODE_TOKEN` | Creates and drives sessions through the OpenCode HTTP API (create, list, prompt, status, messages, abort). OpenCode requires credentials when its server auth is enabled. | A protected OpenCode server answers HTTP 401 and session tools fail. |
| OpenChamber (optional) | `OPENCHAMBER_URL` and `OPENCHAMBER_TOKEN` from `scripts/oc-generate-token.sh` | Registers each new session folder in OpenChamber's project list and creates managed worktrees for `session_create`'s `worktree` option. | Registration is off and you add the folder in the OpenChamber UI; the `worktree` option fails before creating anything. |
| GitHub | `GH_TOKEN` for `gh` and git | Lists an owner's repositories and authenticates HTTPS clone and pull for private repositories. `ALLOWED_OWNERS` limits which owners may be cloned or listed. | Private repositories and `gh` listing fail; public clones may still work. |

## Docker

`docker-compose.yml` and `control.sh` run HTTP mode next to OpenCode on the same host. Copy `.env.example` to `.env`, fill it in and start the stack:

```bash
cp .env.example .env && chmod 600 .env
./control.sh create dev
```

The image has not been built or run by this project yet. See [Docker](https://jordantrizz.github.io/openchamber-mcp/guides/docker) and [Docker operations](https://jordantrizz.github.io/openchamber-mcp/guides/docker-operations).

## Contributing

Read [Development](https://jordantrizz.github.io/openchamber-mcp/contributing/development) before opening a pull request; the [docs site page](https://jordantrizz.github.io/openchamber-mcp/contributing/docs-site) explains how to build and check the documentation.

## Support

If this is useful to you, you can [buy me a coffee](https://managingwp.io/support-coffee/).
