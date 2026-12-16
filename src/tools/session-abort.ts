import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { deps } = ctx;
  server.registerTool(
    "session_abort",
    {
      title: "Abort OpenCode session",
      description:
        "Interrupt a running OpenCode session. " +
        "Limits: it stops the agent only if it is running in the OpenCode server process; it does not delete the session. " +
        'Example: {"sessionId": "ses_abc123"}',
      inputSchema: {
        sessionId: z.string().describe("OpenCode session id"),
      },
    },
    async (args) => {
      try {
        await deps.opencode.abort(args.sessionId);
        return okJson({ sessionId: args.sessionId, aborted: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
