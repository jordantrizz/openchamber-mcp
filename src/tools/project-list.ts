import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { childDirectories, hasGitDir } from "../checkouts.js";
import type { Config } from "../config.js";
import { git, stripCredentials } from "../git.js";
import { resolveInside } from "../paths.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

async function collectCheckouts(dir: string, level: number, out: string[]): Promise<void> {
  for (const full of await childDirectories(dir)) {
    if (await hasGitDir(full)) {
      out.push(full);
      continue;
    }
    if (level + 1 < 2) {
      await collectCheckouts(full, level + 1, out);
    }
  }
}

async function describeCheckout(full: string, config: Config) {
  let remote: string | null = null;
  try {
    const { stdout } = await git(["remote", "get-url", "origin"], { cwd: full, config });
    const trimmed = stdout.trim();
    remote = trimmed ? stripCredentials(trimmed) : null;
  } catch {
    remote = null;
  }

  let branch: string | null = null;
  try {
    const { stdout } = await git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: full, config });
    branch = stdout.trim();
  } catch {
    branch = null;
  }

  let dirty = false;
  try {
    const { stdout } = await git(["status", "--porcelain"], { cwd: full, config });
    dirty = stdout.trim().length > 0;
  } catch {
    dirty = false;
  }

  return { path: full, remote, branch, dirty };
}

export function register(server: McpServer, ctx: ToolContext): void {
  const { config } = ctx;
  server.registerTool(
    "project_list",
    {
      title: "List project folders",
      description:
        "List git checkouts under PROJECTS_DIR (to depth 2, stopping at folders that contain .git) with their origin remote, branch and dirty state. " +
        "Limits: does not follow symlinks and never descends past a checkout. " +
        'Example: {"dest": "audit"}',
      inputSchema: {
        dest: z.string().optional().describe("subfolder inside PROJECTS_DIR to list"),
      },
    },
    async (args) => {
      try {
        const dir = await resolveInside(config.projectsDir, args.dest);
        const checkouts: string[] = [];
        if (await hasGitDir(dir)) {
          checkouts.push(dir);
        } else {
          await collectCheckouts(dir, 0, checkouts);
        }
        const results = [];
        for (const checkout of checkouts) {
          results.push(await describeCheckout(checkout, config));
        }
        return okJson(results);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
