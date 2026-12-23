#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Config } from "./config.js";
import { loadConfig } from "./config.js";
import { startHttpServer, type HttpServerHandle } from "./http.js";
import { createServer } from "./server.js";
import { runStartupChecks } from "./startup-checks.js";

function startChecks(config: Config): void {
  if (!config.startupChecks) return;
  void runStartupChecks(config).catch(() => undefined);
}

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.transport === "http") {
    if (!config.httpToken) {
      process.stderr.write("Error: MCP_HTTP_TOKEN is required for MCP_TRANSPORT=http\n");
      process.exit(2);
    }
    const handle: HttpServerHandle = await startHttpServer(config);
    startChecks(config);
    const stop = (): void => {
      void handle.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return;
  }
  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  startChecks(config);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
});
