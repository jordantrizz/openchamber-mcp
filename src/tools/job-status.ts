import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { deps } = ctx;
  server.registerTool(
    "job_status",
    {
      title: "Job status",
      description:
        "Return the current state, progress, result or error of a background job by its job_id. " +
        "Limits: jobs live in memory only and are lost on restart; an unknown job_id is an error. " +
        'Example: {"job_id": "job_0123456789ab"}',
      inputSchema: {
        job_id: z.string().describe("job id returned by a background tool"),
      },
    },
    async (args) => {
      const job = deps.jobs.get(args.job_id);
      if (!job) return errorResult(`Unknown job_id: ${args.job_id}`);
      return okJson(job);
    },
  );
}
