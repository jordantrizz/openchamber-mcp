import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "./config.js";
import { JobRegistry } from "./jobs.js";
import { createOpenCodeClient } from "./opencode/client.js";
import { createServer, type Deps } from "./server.js";

const REQUIRED_TOKEN_ERROR = "MCP_HTTP_TOKEN is required for MCP_TRANSPORT=http";

function sendJson(res: http.ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(value));
}

function hasBearerToken(header: string | undefined, expected: string): boolean {
  if (!header || !header.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header.slice("Bearer ".length), "utf8");
  const wanted = Buffer.from(expected, "utf8");
  if (provided.length !== wanted.length) return false;
  return crypto.timingSafeEqual(provided, wanted);
}

function formatHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

export interface HttpServerHandle {
  url: string;
  close(): Promise<void>;
}

export async function startHttpServer(
  config: Config,
  deps?: Partial<Deps>,
): Promise<HttpServerHandle> {
  const token = config.httpToken;
  if (!token) {
    throw new Error(REQUIRED_TOKEN_ERROR);
  }

  const sharedDeps: Deps = {
    opencode: deps?.opencode ?? createOpenCodeClient(config),
    jobs: deps?.jobs ?? new JobRegistry(),
    ...(deps?.sessionWait !== undefined ? { sessionWait: deps.sessionWait } : {}),
  };

  const active = new Set<{ server: ReturnType<typeof createServer>; transport: StreamableHTTPServerTransport }>();

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!hasBearerToken(authHeader, token)) {
      sendJson(res, 401, { error: "Unauthorized" }, { "www-authenticate": "Bearer" });
      return;
    }

    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" }, { allow: "POST" });
      return;
    }

    const server = createServer(config, sharedDeps);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const entry = { server, transport };
    active.add(entry);
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } finally {
      active.delete(entry);
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  };

  const httpServer = http.createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: message });
      } else {
        res.end();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      httpServer.off("listening", onListening);
      reject(err);
    };
    const onListening = (): void => {
      httpServer.off("error", onError);
      resolve();
    };
    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(config.httpPort, config.httpHost);
  });

  const address = httpServer.address() as AddressInfo;
  const url = `http://${formatHost(config.httpHost)}:${address.port}/mcp`;
  process.stderr.write(`openchamber-mcp listening on ${url}\n`);

  return {
    url,
    close: async () => {
      for (const entry of active) {
        await entry.transport.close().catch(() => {});
        await entry.server.close().catch(() => {});
      }
      active.clear();
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
}
