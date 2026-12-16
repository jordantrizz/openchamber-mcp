import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { cloneRepo } from "../clone.js";
import { resolveInside, safeName } from "../paths.js";
import { assertOwnerAllowed, parseRepo } from "../repo-spec.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config } = ctx;
  server.registerTool(
    "project_clone",
    {
      title: "Clone a repository",
      description:
        "Clone one git repository (owner/repo or a full URL under GIT_BASE_URL) into a folder inside PROJECTS_DIR and return its path, remote, branch and commit. " +
        "Limits: refuses paths outside PROJECTS_DIR, owners outside ALLOWED_OWNERS, and existing folders (never overwrites); only the configured git host is accepted. " +
        'Example: {"repo": "https://github.com/acme/app", "dest": "~/projects"}',
      inputSchema: {
        repo: z.string().describe("owner/repo or a full repository URL"),
        dest: z.string().optional().describe("destination subfolder inside PROJECTS_DIR"),
        name: z.string().optional().describe("folder name to use instead of the repo name"),
        branch: z.string().optional().describe("branch to check out"),
        depth: z.number().int().min(1).max(1000).optional().describe("shallow clone depth"),
      },
    },
    async (args) => {
      try {
        const spec = parseRepo(args.repo, config);
        assertOwnerAllowed(spec.owner, config);
        const destDir = await resolveInside(config.projectsDir, args.dest);
        const target = path.join(destDir, safeName(args.name ?? spec.name));
        const result = await cloneRepo(
          spec,
          target,
          { branch: args.branch, depth: args.depth },
          config,
        );
        return okJson(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
