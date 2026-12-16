import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { projectStart } from "../flows.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "project_start",
    {
      title: "Clone a repository and start a session",
      description:
        "Clone one git repository (owner/repo or a full URL under GIT_BASE_URL) into a folder inside PROJECTS_DIR, create an OpenCode session there with the prompt, and return { path, remote, branch, commit, sessionId } in one call. " +
        "Limits: refuses paths outside PROJECTS_DIR, owners outside ALLOWED_OWNERS, and existing folders (never overwrites) before any session request; only the configured git host is accepted; if the clone succeeds but the session fails, the error names the cloned path and the clone is left in place. " +
        'Example: {"repo": "acme/app", "prompt": "Explain this codebase."}',
      inputSchema: {
        repo: z.string().describe("owner/repo or a full repository URL"),
        prompt: z.string().describe("prompt for the new session"),
        dest: z.string().optional().describe("destination subfolder inside PROJECTS_DIR"),
        name: z.string().optional().describe("folder name to use instead of the repo name"),
        branch: z.string().optional().describe("branch to check out"),
        depth: z.number().int().min(1).max(1000).optional().describe("shallow clone depth"),
        agent: z.string().optional().describe("optional OpenCode agent"),
        model: z.string().optional().describe("optional model as provider/model"),
        title: z.string().optional().describe("optional session title"),
      },
    },
    async (args) => {
      try {
        const result = await projectStart(
          {
            repo: args.repo,
            prompt: args.prompt,
            ...(args.dest !== undefined ? { dest: args.dest } : {}),
            ...(args.name !== undefined ? { name: args.name } : {}),
            ...(args.branch !== undefined ? { branch: args.branch } : {}),
            ...(args.depth !== undefined ? { depth: args.depth } : {}),
            ...(args.agent !== undefined ? { agent: args.agent } : {}),
            ...(args.model !== undefined ? { model: args.model } : {}),
            ...(args.title !== undefined ? { title: args.title } : {}),
          },
          ctx,
        );
        return okJson(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
