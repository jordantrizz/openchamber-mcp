import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "./config.js";
import { JobRegistry } from "./jobs.js";
import { createOpenCodeClient, type OpenCodeClient } from "./opencode/client.js";
import { register as registerHealth } from "./tools/health.js";
import { register as registerJobList } from "./tools/job-list.js";
import { register as registerJobStatus } from "./tools/job-status.js";
import { register as registerOrgAudit } from "./tools/org-audit.js";
import { register as registerOrgClone } from "./tools/org-clone.js";
import { register as registerProjectClone } from "./tools/project-clone.js";
import { register as registerProjectList } from "./tools/project-list.js";
import { register as registerProjectPull } from "./tools/project-pull.js";
import { register as registerProjectStart } from "./tools/project-start.js";
import { register as registerSessionAbort } from "./tools/session-abort.js";
import { register as registerSessionCreate } from "./tools/session-create.js";
import { register as registerSessionList } from "./tools/session-list.js";
import { register as registerSessionMessages } from "./tools/session-messages.js";
import { register as registerSessionPrompt } from "./tools/session-prompt.js";
import { register as registerSessionStatus } from "./tools/session-status.js";

const require = createRequire(import.meta.url);

function loadPackage(): { name: string; version: string } {
  const candidates = ["../package.json", "../../package.json"];
  for (const candidate of candidates) {
    try {
      return require(candidate) as { name: string; version: string };
    } catch {
      // try the next path (dist/ vs build-test/src/)
    }
  }
  return { name: "openchamber-mcp", version: "0.2.0" };
}

const pkg = loadPackage();

export interface SessionWaitOptions {
  pollMs?: number;
  now?: () => number;
}

export interface Deps {
  opencode: OpenCodeClient;
  jobs: JobRegistry;
  sessionWait?: SessionWaitOptions;
}

export interface ToolContext {
  config: Config;
  deps: Deps;
}

export function createServer(config: Config, deps?: Partial<Deps>): McpServer {
  const server = new McpServer({
    name: "openchamber-mcp",
    version: pkg.version,
  });
  const ctx: ToolContext = {
    config,
    deps: {
      opencode: deps?.opencode ?? createOpenCodeClient(config),
      jobs: deps?.jobs ?? new JobRegistry(),
      ...(deps?.sessionWait !== undefined ? { sessionWait: deps.sessionWait } : {}),
    },
  };
  registerHealth(server, ctx);
  registerJobList(server, ctx);
  registerJobStatus(server, ctx);
  registerOrgAudit(server, ctx);
  registerOrgClone(server, ctx);
  registerProjectClone(server, ctx);
  registerProjectList(server, ctx);
  registerProjectPull(server, ctx);
  registerProjectStart(server, ctx);
  registerSessionAbort(server, ctx);
  registerSessionCreate(server, ctx);
  registerSessionList(server, ctx);
  registerSessionMessages(server, ctx);
  registerSessionPrompt(server, ctx);
  registerSessionStatus(server, ctx);
  return server;
}
