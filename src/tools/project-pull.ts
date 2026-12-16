import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { childDirectories, hasGitDir } from "../checkouts.js";
import type { Config } from "../config.js";
import { git } from "../git.js";
import { resolveInside } from "../paths.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

async function pullOne(
  full: string,
  config: Config,
): Promise<{ path: string; ok: boolean; summary?: string; error?: string }> {
  try {
    const { stdout, stderr } = await git(["pull", "--ff-only"], { cwd: full, config });
    const summary = stdout.trim() || stderr.trim();
    return summary ? { path: full, ok: true, summary } : { path: full, ok: true };
  } catch (err) {
    return {
      path: full,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function register(server: McpServer, ctx: ToolContext): void {
  const { config } = ctx;
  server.registerTool(
    "project_pull",
    {
      title: "Pull project folders",
      description:
        "Run git pull --ff-only in one checkout, or in every direct child folder that holds .git (for an org-style folder). " +
        "Limits: path must be inside PROJECTS_DIR; a non-fast-forward or failed pull is reported for that repo only and does not stop the others. " +
        'Example: {"path": "acme-audit"}',
      inputSchema: {
        path: z.string().describe("checkout folder or parent folder of checkouts inside PROJECTS_DIR"),
      },
    },
    async (args) => {
      try {
        const target = await resolveInside(config.projectsDir, args.path);
        const results = [];
        if (await hasGitDir(target)) {
          results.push(await pullOne(target, config));
        } else {
          for (const full of await childDirectories(target)) {
            if (await hasGitDir(full)) {
              results.push(await pullOne(full, config));
            }
          }
        }
        return okJson({ results });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
