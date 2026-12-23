import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { redactedConfig } from "../config.js";
import { checkGh, checkGit, checkOpenChamberHealth, checkOpenCode, checkProjectsDir } from "../health.js";
import { loadPackage } from "../package-info.js";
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
        const [projectsDir, git, gh, opencode, openchamber] = await Promise.all([
          checkProjectsDir(config),
          checkGit(config),
          checkGh(config),
          checkOpenCode(config, deps.opencode),
          checkOpenChamberHealth(config),
        ]);
        return okJson({
          version: loadPackage().version,
          projectsDir,
          git,
          gh,
          opencode,
          openchamber,
          config: redactedConfig(config),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
