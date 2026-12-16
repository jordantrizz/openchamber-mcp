import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { orgAudit } from "../flows.js";
import { resolveInside, safeName } from "../paths.js";
import { assertOwnerAllowed } from "../repo-spec.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "org_audit",
    {
      title: "Clone an owner's repos and start an audit session",
      description:
        "Start a background job that clones every matching repository of a GitHub org or user into a folder inside PROJECTS_DIR, then creates an OpenCode session there with the prompt (title defaults to 'Audit <owner>') and returns { job_id, dest } immediately; poll job_status for { clone: { cloned, skipped, failed }, sessionId, directory }. " +
        "Limits: refuses paths outside PROJECTS_DIR, owners outside ALLOWED_OWNERS and unsafe names before any clone; existing repo folders are skipped and never overwritten; the audit session starts even when some or all clones fail, as long as dest exists; jobs live in memory only and are lost on restart; clones at most three repos at once. " +
        'Example: {"owner": "acme", "dest": "~/projects/acme-audit", "prompt": "Audit these repos for security issues."}',
      inputSchema: {
        owner: z.string().describe("GitHub org or user name"),
        dest: z.string().describe("destination subfolder inside PROJECTS_DIR"),
        prompt: z.string().describe("prompt for the audit session"),
        agent: z.string().optional().describe("optional OpenCode agent"),
        model: z.string().optional().describe("optional model as provider/model"),
        title: z.string().optional().describe("optional session title (default 'Audit <owner>')"),
        includeForks: z
          .boolean()
          .optional()
          .describe("include forked repositories (default false)"),
        includeArchived: z
          .boolean()
          .optional()
          .describe("include archived repositories (default false)"),
        match: z.string().optional().describe("name glob with * and ?, case-insensitive"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .optional()
          .describe("maximum number of repos to list (1..5000)"),
        depth: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("shallow clone depth"),
      },
    },
    async (args) => {
      try {
        assertOwnerAllowed(args.owner, config);
        safeName(args.owner);
        const destDir = await resolveInside(config.projectsDir, args.dest);
        const job = deps.jobs.start("org_audit", (update) =>
          orgAudit(
            {
              owner: args.owner,
              dest: args.dest,
              prompt: args.prompt,
              ...(args.agent !== undefined ? { agent: args.agent } : {}),
              ...(args.model !== undefined ? { model: args.model } : {}),
              ...(args.title !== undefined ? { title: args.title } : {}),
              includeForks: args.includeForks ?? false,
              includeArchived: args.includeArchived ?? false,
              ...(args.match !== undefined ? { match: args.match } : {}),
              ...(args.limit !== undefined ? { limit: args.limit } : {}),
              ...(args.depth !== undefined ? { depth: args.depth } : {}),
            },
            ctx,
            update,
          ),
        );
        return okJson({ job_id: job.id, dest: destDir });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
