import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveInside } from "../paths.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "agent_list",
    {
      title: "List OpenCode agents",
      description:
        "List visible OpenCode agents, optionally for one folder inside PROJECTS_DIR. " +
        "Limits: hidden agents are omitted; descriptions longer than 200 characters are cut. " +
        'Example: {"directory": "~/projects/acme-audit"}',
      inputSchema: { directory: z.string().optional().describe("optional folder inside PROJECTS_DIR") },
    },
    async (args) => {
      try {
        const directory = args.directory === undefined ? undefined : await resolveInside(config.projectsDir, args.directory);
        const all = await deps.opencode.listAgents(directory === undefined ? {} : { directory });
        const agents = all.filter((a) => !a.hidden).map((a) => {
          if (a.description === undefined || a.description.length <= 200) return a;
          return { ...a, description: `${a.description.slice(0, 200)}…`, descriptionTruncated: true };
        });
        return okJson({ agents, total: agents.length });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
