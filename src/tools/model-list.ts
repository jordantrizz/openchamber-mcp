import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveInside } from "../paths.js";
import type { ToolContext } from "../server.js";
import { errorResult, okJson } from "./util.js";

export function register(server: McpServer, ctx: ToolContext): void {
  const { config, deps } = ctx;
  server.registerTool(
    "model_list",
    {
      title: "List OpenCode models",
      description:
        "List chat models and the default model, optionally for a folder inside PROJECTS_DIR. " +
        "Limits: filter matches provider, id or name case-insensitively; limit is 1..50 (default 20). " +
        'Example: {"filter": "deepseek", "limit": 10}',
      inputSchema: {
        directory: z.string().optional().describe("optional folder inside PROJECTS_DIR"),
        filter: z.string().optional().describe("case-insensitive substring filter"),
        limit: z.number().int().min(1).max(50).optional().describe("maximum models (default 20)"),
      },
    },
    async (args) => {
      try {
        const directory = args.directory === undefined ? undefined : await resolveInside(config.projectsDir, args.directory);
        const where = directory === undefined ? {} : { directory };
        const [models, defaultModel] = await Promise.all([
          deps.opencode.listModels(where),
          deps.opencode.getDefaultModel(where).catch(() => undefined),
        ]);
        const needle = args.filter?.toLowerCase();
        const matched = models.filter((m) => !needle || `${m.model} ${m.name ?? ""}`.toLowerCase().includes(needle));
        const limit = args.limit ?? 20;
        const shown = matched.slice(0, limit);
        return okJson({
          default: defaultModel ?? null,
          models: shown,
          total: models.length,
          matched: matched.length,
          truncated: matched.length > shown.length,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
