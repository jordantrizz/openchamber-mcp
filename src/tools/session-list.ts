import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveInside } from "../paths.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "session_list",
    {
      title: "List OpenCode sessions",
      description:
        "List OpenCode sessions, optionally filtered to one folder inside PROJECTS_DIR (exact directory match). " +
        "Limits: folder paths must be inside PROJECTS_DIR; the server returns its default page of sessions. " +
        'Example: {"directory": "~/projects/acme-audit"}',
      inputSchema: {
        directory: z.string().optional().describe("optional folder inside PROJECTS_DIR"),
      },
    },
    async (args) => {
      try {
        if (args.directory === undefined) {
          return okJson({ sessions: await deps.opencode.listSessions() });
        }
        const resolved = await resolveInside(config.projectsDir, args.directory);
        return okJson({ sessions: await deps.opencode.listSessions({ directory: resolved }) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
