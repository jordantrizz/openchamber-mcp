import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveInside } from "../paths.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "session_status",
    {
      title: "OpenCode session status",
      description:
        "Return the status (idle, busy, error or unknown) of one OpenCode session by sessionId, or of every session in a folder inside PROJECTS_DIR by directory. " +
        "Limits: pass exactly one of sessionId or directory; folder paths must be inside PROJECTS_DIR. " +
        'Example: {"sessionId": "ses_abc123"} or {"directory": "~/projects/acme-audit"}',
      inputSchema: {
        sessionId: z.string().optional().describe("OpenCode session id"),
        directory: z.string().optional().describe("folder inside PROJECTS_DIR"),
      },
    },
    async (args) => {
      try {
        if ((args.sessionId === undefined) === (args.directory === undefined)) {
          throw new Error("Provide exactly one of sessionId or directory");
        }
        if (args.sessionId !== undefined) {
          return okJson(await deps.opencode.getStatus(args.sessionId));
        }
        const resolved = await resolveInside(config.projectsDir, args.directory);
        const sessions = await deps.opencode.listSessions({ directory: resolved });
        const statuses = [];
        for (const session of sessions) {
          statuses.push(await deps.opencode.getStatus(session.id));
        }
        return okJson({ directory: resolved, statuses });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
