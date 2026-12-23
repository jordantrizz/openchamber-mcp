import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createSessionInFolder } from "../flows.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "session_create",
    {
      title: "Create OpenCode session",
      description:
        "Create an OpenCode session in an existing folder inside PROJECTS_DIR, optionally send a first prompt without waiting, " +
        "and register the folder with OpenChamber when OPENCHAMBER_URL and OPENCHAMBER_TOKEN are configured. " +
        "Limits: the folder must already exist inside PROJECTS_DIR; registration is reported but never prevents the session; prompts are not waited on. " +
        'Example: {"directory": "~/projects/acme-audit", "title": "Audit", "prompt": "Audit these repos for security issues."}',
      inputSchema: {
        directory: z.string().describe("existing folder inside PROJECTS_DIR"),
        title: z.string().optional().describe("optional session title"),
        agent: z.string().optional().describe("optional OpenCode agent"),
        model: z.string().optional().describe("optional model as provider/model"),
        prompt: z.string().optional().describe("optional first prompt, sent without waiting"),
        lead: z.boolean().optional().describe("mark the session as an OpenChamber lead (internal metadata)"),
      },
    },
    async (args) => {
      try {
        return okJson(
          await createSessionInFolder(
            args.directory,
            {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.agent !== undefined ? { agent: args.agent } : {}),
              ...(args.model !== undefined ? { model: args.model } : {}),
              ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
              ...(args.lead === true ? { lead: true } : {}),
            },
            ctx,
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
