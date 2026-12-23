import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readRecentMessages } from "../messages.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { deps } = ctx;
  server.registerTool(
    "session_messages",
    {
      title: "OpenCode session messages",
      description:
        "Return recent messages oldest to newest, trimmed to 2000 chars per part and 20000 total. " +
        "Idle markers and reasoning are left out by default; tools are included. limit is 1..50 (default 10). " +
        'Example: {"sessionId": "ses_abc123", "limit": 10}',
      inputSchema: {
        sessionId: z.string().describe("OpenCode session id"),
        limit: z.number().int().min(1).max(50).optional().describe("number of recent messages (default 10)"),
        includeIdle: z.boolean().optional().describe("include idle status messages (default false)"),
        includeReasoning: z.boolean().optional().describe("include reasoning parts (default false)"),
        includeTools: z.boolean().optional().describe("include tool parts (default true)"),
      },
    },
    async (args) => {
      try {
        return okJson(
          await readRecentMessages(deps.opencode, args.sessionId, {
            limit: args.limit ?? 10,
            includeIdle: args.includeIdle ?? false,
            includeReasoning: args.includeReasoning ?? false,
            includeTools: args.includeTools ?? true,
          }),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
