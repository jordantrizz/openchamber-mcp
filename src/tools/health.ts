import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { redactedConfig } from "../config.js";
import { checkGh, checkGit, checkOpenCode, checkProjectsDir } from "../health.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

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
        const [projectsDir, git, gh, opencode] = await Promise.all([
          checkProjectsDir(config),
          checkGit(config),
          checkGh(config),
          checkOpenCode(config, deps.opencode),
        ]);
        return okJson({
          projectsDir,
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
