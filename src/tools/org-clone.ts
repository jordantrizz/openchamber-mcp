import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { orgClone } from "../org-clone.js";
import { resolveInside, safeName } from "../paths.js";
import { assertOwnerAllowed } from "../repo-spec.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "org_clone",
    {
      title: "Clone an owner's repositories",
      description:
        "Start a background job that clones every matching repository of a GitHub org or user into a folder inside PROJECTS_DIR and return { job_id, dest } immediately; poll job_status with the job_id to get { cloned, skipped, failed }. " +
        "Limits: refuses paths outside PROJECTS_DIR, owners outside ALLOWED_OWNERS and unsafe names before any clone; existing folders are skipped and never overwritten; jobs live in memory only and are lost on restart; clones at most three repos at once. " +
        'Example: {"owner": "acme", "dest": "~/projects/acme-audit"}',
      inputSchema: {
        owner: z.string().describe("GitHub org or user name"),
        dest: z.string().describe("destination subfolder inside PROJECTS_DIR"),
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
        const job = deps.jobs.start("org_clone", (update) =>
          orgClone(
            {
              owner: args.owner,
              dest: args.dest,
              includeForks: args.includeForks ?? false,
              includeArchived: args.includeArchived ?? false,
              match: args.match,
              limit: args.limit,
              depth: args.depth,
            },
            config,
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
