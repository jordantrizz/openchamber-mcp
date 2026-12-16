import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { redactedConfig } from "../config.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

const execFileAsync = promisify(execFile);

async function checkCommand(
  bin: string,
  args: string[],
): Promise<{ ok: boolean; stdout: string }> {
  try {
    const { stdout } = await execFileAsync(bin, args, {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return { ok: true, stdout: String(stdout) };
  } catch {
    return { ok: false, stdout: "" };
  }
}

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "health",
    {
      title: "Health check",
      description:
        "Check the server environment: the projects folder, git, gh, the OpenCode server and the effective (redacted) configuration. " +
        "Limits: it only probes reachability and auth exist; it does not list repos or change anything. " +
        "Example: {}",
      inputSchema: {},
    },
    async () => {
      try {
        let exists = false;
        let writable = false;
        try {
          const stat = await fs.stat(config.projectsDir);
          exists = stat.isDirectory();
          if (exists) {
            await fs.access(config.projectsDir, fs.constants.W_OK);
            writable = true;
          }
        } catch {
          // missing or unreadable folder is reported as exists/writable false
        }

        const gitCheck = await checkCommand(config.gitBin, ["--version"]);
        const git = {
          ok: gitCheck.ok,
          ...(gitCheck.ok ? { version: gitCheck.stdout.trim() } : {}),
        };

        const ghVersion = await checkCommand(config.ghBin, ["--version"]);
        const gh: { ok: boolean; authenticated?: boolean } = { ok: ghVersion.ok };
        if (ghVersion.ok) {
          const auth = await checkCommand(config.ghBin, ["auth", "status"]);
          gh.authenticated = auth.ok;
        }

        const health = await deps.opencode.health();
        const opencode = {
          url: config.opencodeUrl,
          ok: health.ok,
          ...(health.status !== undefined ? { status: health.status } : {}),
          ...(health.error !== undefined ? { error: health.error } : {}),
        };

        return okJson({
          projectsDir: { path: config.projectsDir, exists, writable },
          git,
          gh,
          opencode,
          config: redactedConfig(config),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
