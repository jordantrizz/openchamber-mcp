import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "../server.js";
import { okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { deps } = ctx;
  server.registerTool(
    "job_list",
    {
      title: "List jobs",
      description:
        "List background jobs newest first with their state, timestamps and progress, without results. " +
        "Limits: jobs live in memory only and are lost on restart; use job_status for a job's result. " +
        "Example: {}",
      inputSchema: {},
    },
    async () => {
      const jobs = deps.jobs.list().map((job) => ({
        id: job.id,
        kind: job.kind,
        state: job.state,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        progress: job.progress,
      }));
      return okJson({ jobs });
    },
  );
}
