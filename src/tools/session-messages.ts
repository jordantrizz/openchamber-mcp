import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "../server.js";
import { trimMessages } from "../trim.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { deps } = ctx;
  server.registerTool(
    "session_messages",
    {
      title: "OpenCode session messages",
      description:
        "Return the most recent messages from an OpenCode session, oldest to newest, trimmed to fit a client's context: " +
        "keeps the last limit messages, cuts long text/tool outputs to 2000 chars and caps the total JSON size at 20000 chars. " +
        "Limits: limit is 1..50 (default 10). omitted counts the older messages left out of what was read, a lower bound: " +
        "only limit+1 messages are read, so omitted > 0 means older messages exist, not how many. " +
        "truncated is true when any message was left out or cut. " +
        'Example: {"sessionId": "ses_abc123", "limit": 10}',
      inputSchema: {
        sessionId: z.string().describe("OpenCode session id"),
        limit: z.number().int().min(1).max(50).optional().describe("number of recent messages (default 10)"),
      },
    },
    async (args) => {
      try {
        const limit = args.limit ?? 10;
        // One extra message tells trimMessages that older ones exist.
        const messages = await deps.opencode.getMessages(args.sessionId, { limit: limit + 1 });
        return okJson(trimMessages(messages, { limit }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
