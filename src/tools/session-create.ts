import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createSessionInFolder, createSessionWithWorktree } from "../flows.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "session_create",
    {
      title: "Create OpenCode session",
      description:
        "Create an OpenCode session in an existing folder inside PROJECTS_DIR, or with the optional worktree setting create a managed git worktree from that repo folder and start the session in it. " +
        "Optionally send a first prompt without waiting, and register the folder with OpenChamber when OPENCHAMBER_URL and OPENCHAMBER_TOKEN are configured. " +
        "Limits: the folder must already exist inside PROJECTS_DIR; worktree creation requires OPENCHAMBER_URL and OPENCHAMBER_TOKEN, starts the new branch from the main checkout's current HEAD, leaves uncommitted changes in the main checkout, and never deletes a created worktree even if session creation fails; registration is reported but never prevents the session; prompts are not waited on. " +
        'Example: {"directory": "~/projects/acme-audit", "title": "Audit", "prompt": "Audit these repos for security issues."} ' +
        'Worktree example: {"directory": "~/projects/acme-repo", "worktree": {"name": "fix-login", "branch": "feat/fix-login"}, "title": "Fix login", "prompt": "Inspect the login flow."}',
      inputSchema: {
        directory: z.string().describe("existing folder inside PROJECTS_DIR"),
        title: z.string().optional().describe("optional session title"),
        agent: z.string().optional().describe("optional OpenCode agent"),
        model: z.string().optional().describe("optional model as provider/model"),
        prompt: z.string().optional().describe("optional first prompt, sent without waiting"),
        lead: z.boolean().optional().describe("mark the session as an OpenChamber lead (internal metadata)"),
        worktree: z
          .object({
            name: z.string().describe("safe folder name for the managed worktree"),
            branch: z.string().optional().describe("new local branch name; defaults to openchamber/<name>"),
          })
          .optional()
          .describe("create a managed git worktree from the repo folder and start the session in it (requires OpenChamber)"),
      },
    },
    async (args) => {
      try {
        const opts = {
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.agent !== undefined ? { agent: args.agent } : {}),
          ...(args.model !== undefined ? { model: args.model } : {}),
          ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
          ...(args.lead === true ? { lead: true } : {}),
        };
        return okJson(
          args.worktree !== undefined
            ? await createSessionWithWorktree(
                args.directory,
                {
                  ...opts,
                  worktree: {
                    name: args.worktree.name,
                    ...(args.worktree.branch !== undefined ? { branch: args.worktree.branch } : {}),
                  },
                },
                ctx,
              )
            : await createSessionInFolder(args.directory, opts, ctx),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
