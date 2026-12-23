import http from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedOpenChamberRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  authorized: boolean;
}

export interface FakeOpenChamber {
  url: string;
  requests: RecordedOpenChamberRequest[];
  close(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function startFakeOpenChamber(
  opts: { token?: string; trustRequired?: boolean; failWith?: number } = {},
): Promise<FakeOpenChamber> {
  const requests: RecordedOpenChamberRequest[] = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const headers: Record<string, string | string[] | undefined> = { ...req.headers };
      delete headers.authorization;
      const authorized =
        opts.token === undefined ? true : req.headers.authorization === `Bearer ${opts.token}`;
      requests.push({
        method: req.method ?? "GET",
        url: req.url ?? "/",
        headers,
        body,
        authorized,
      });

      const send = (status: number, value: unknown): void => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };

      if (!authorized) {
        send(401, { error: "Unauthorized" });
        return;
      }

      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/api/config/settings" && req.method === "GET") {
        send(200, { projects: [] });
        return;
      }
      if (pathname === "/api/projects/session-directory" && req.method === "POST") {
        if (opts.failWith !== undefined) {
          send(opts.failWith, { error: "fake failure" });
          return;
        }
        let json: Record<string, unknown> = {};
        try {
          const value: unknown = JSON.parse(body);
          if (isRecord(value)) json = value;
        } catch {
          send(400, { error: "Invalid JSON" });
          return;
        }
        const directory = typeof json.directory === "string" ? json.directory : "";
        if (opts.trustRequired) {
          send(403, { code: "opencode_trust_required", directory });
          return;
        }
        send(200, {
          project: { id: "proj_openchamber", path: directory },
          directory,
        });
        return;
      }

      send(404, { error: "Not found" });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
