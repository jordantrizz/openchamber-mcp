import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "../server.js";
import { trimMessages } from "../trim.js";
import { errorResult, okJson } from "./util.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function register(server: McpServer, ctx: ToolContext): void {
  const { deps } = ctx;
  server.registerTool(
    "session_prompt",
    {
      title: "Prompt an OpenCode session",
      description:
        "Send a prompt to an existing OpenCode session. With wait=true it starts an in-memory session_wait job that polls status until idle or error " +
        "and returns { sessionId, job_id }; the job result has the state and the last 3 trimmed messages. " +
        "Limits: jobs live in memory only; timeoutSec is 5..3600 (default 600) and a timeout fails the job without aborting the session. " +
        'Example: {"sessionId": "ses_abc123", "prompt": "Summarize the open issues.", "wait": true, "timeoutSec": 300}',
      inputSchema: {
        sessionId: z.string().describe("OpenCode session id"),
        prompt: z.string().describe("prompt text to send"),
        wait: z.boolean().optional().describe("start a job that waits for idle/error (default false)"),
        timeoutSec: z.number().int().min(5).max(3600).optional().describe("job timeout in seconds (default 600)"),
      },
    },
    async (args) => {
      try {
        await deps.opencode.sendPrompt(args.sessionId, { text: args.prompt });
        if (!args.wait) {
          return okJson({ sessionId: args.sessionId, sent: true });
        }
        const timeoutSec = args.timeoutSec ?? 600;
        const pollMs = deps.sessionWait?.pollMs ?? 1000;
        const now = deps.sessionWait?.now ?? Date.now;
        const sessionId = args.sessionId;
        const job = deps.jobs.start("session_wait", async () => {
          const startedAt = now();
          let status = await deps.opencode.getStatus(sessionId);
          while (status.state !== "idle" && status.state !== "error") {
            if (now() - startedAt >= timeoutSec * 1000) {
              throw new Error(`timed out after ${timeoutSec} s`);
            }
            await sleep(pollMs);
            status = await deps.opencode.getStatus(sessionId);
          }
          const messages = trimMessages(await deps.opencode.getMessages(sessionId, { limit: 4 }), { limit: 3 });
          return { state: status.state, messages };
        });
        return okJson({ sessionId, job_id: job.id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
