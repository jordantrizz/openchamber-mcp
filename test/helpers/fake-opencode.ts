import http from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  authorized: boolean;
}

export type FakeSessionState = "idle" | "busy" | "error";

export interface FakeMessage {
  id?: string;
  type: string;
  text?: string;
  content?: unknown[];
  time?: { created?: number; completed?: number };
  [key: string]: unknown;
}

export interface FakeOpenCode {
  url: string;
  requests: RecordedRequest[];
  setStatus(id: string, state: FakeSessionState): void;
  addMessages(id: string, msgs: FakeMessage[]): void;
  close(): Promise<void>;
}

interface SessionRecord {
  id: string;
  title?: string;
  location: { directory: string };
  time: { created: number; updated: number };
  outcome?: string;
  agent?: string;
  model?: unknown;
  status: FakeSessionState;
  messages: Array<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function startFakeOpenCode(
  opts: {
    password?: string;
    username?: string;
    token?: string;
    busyMs?: number;
    failCreate?: number;
    failPrompt?: number;
    agents?: Array<{ id: string; name?: string; mode?: string; hidden?: boolean }>;
    models?: Array<{ providerID: string; modelID: string; name?: string }>;
    sessionDirectory?: string;
  } = {},
): Promise<FakeOpenCode> {
  const username = opts.username ?? "opencode";
  const busyMs = opts.busyMs ?? 30;
  const requests: RecordedRequest[] = [];
  const sessions = new Map<string, SessionRecord>();
  const timers = new Set<NodeJS.Timeout>();
  let counter = 0;

  function nextId(prefix: string): string {
    counter += 1;
    return `${prefix}_${String(counter).padStart(6, "0")}`;
  }

  function isAuthorized(req: http.IncomingMessage): boolean {
    if (opts.password !== undefined) {
      const expected = "Basic " + Buffer.from(`${username}:${opts.password}`).toString("base64");
      return req.headers.authorization === expected;
    }
    if (opts.token !== undefined) {
      return req.headers.authorization === `Bearer ${opts.token}`;
    }
    return true;
  }

  function publicSession(record: SessionRecord): Record<string, unknown> {
    return {
      id: record.id,
      projectID: "proj_test",
      title: record.title,
      location: record.location,
      time: record.time,
      ...(record.agent !== undefined ? { agent: record.agent } : {}),
      ...(record.model !== undefined ? { model: record.model } : {}),
      ...(record.outcome !== undefined ? { outcome: record.outcome } : {}),
    };
  }

  function sendJson(res: http.ServerResponse, status: number, value: unknown): void {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  }

  function notFound(res: http.ServerResponse, id: string): void {
    sendJson(res, 404, {
      _tag: "SessionNotFoundError",
      sessionID: id,
      message: `Session not found: ${id}`,
    });
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const headers: Record<string, string | string[] | undefined> = { ...req.headers };
      delete headers.authorization;
      const authorized = isAuthorized(req);
      requests.push({
        method: req.method ?? "GET",
        url: req.url ?? "/",
        headers,
        body,
        authorized,
      });

      if (!authorized) {
        sendJson(res, 401, { _tag: "UnauthorizedError", message: "Authentication required" });
        return;
      }

      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = parsed.pathname;
      const method = req.method ?? "GET";
      let json: Record<string, unknown> = {};
      if (body.length > 0) {
        try {
          const value: unknown = JSON.parse(body);
          if (isRecord(value)) json = value;
        } catch {
          sendJson(res, 400, { _tag: "InvalidRequestError", message: "Expected a valid JSON body", kind: "Payload" });
          return;
        }
      }

      if (pathname === "/api/info" && method === "GET") {
        sendJson(res, 200, {
          version: "2.5.1",
          pid: 12345,
          urls: [],
          paths: {},
          capabilities: { persistentPty: true },
        });
        return;
      }

      if (pathname === "/api/agent" && method === "GET") {
        if (opts.agents === undefined) {
          sendJson(res, 404, { _tag: "NotFoundError", message: "Not found" });
          return;
        }
        sendJson(res, 200, { data: opts.agents });
        return;
      }

      if (pathname === "/api/model" && method === "GET") {
        if (opts.models === undefined) {
          sendJson(res, 404, { _tag: "NotFoundError", message: "Not found" });
          return;
        }
        sendJson(res, 200, { data: opts.models });
        return;
      }

      if (pathname === "/api/model/default" && method === "GET") {
        if (opts.models === undefined || opts.models.length === 0) {
          sendJson(res, 404, { _tag: "NotFoundError", message: "Not found" });
          return;
        }
        const first = opts.models[0];
        sendJson(res, 200, { data: { providerID: first.providerID, id: first.modelID } });
        return;
      }

      if (pathname === "/api/session" && method === "POST") {
        if (opts.failCreate !== undefined) {
          sendJson(res, opts.failCreate, {
            _tag: "InvalidRequestError",
            message: "fake create failure",
          });
          return;
        }
        const location = opts.sessionDirectory !== undefined
          ? { directory: opts.sessionDirectory }
          : isRecord(json.location) && typeof json.location.directory === "string"
            ? { directory: json.location.directory }
            : { directory: process.cwd() };
        const now = Date.now();
        const record: SessionRecord = {
          id: nextId("ses"),
          ...(typeof json.title === "string" ? { title: json.title } : {}),
          ...(typeof json.agent === "string" ? { agent: json.agent } : {}),
          ...(json.model !== undefined ? { model: json.model } : {}),
          location,
          time: { created: now, updated: now },
          status: "idle",
          messages: [],
        };
        sessions.set(record.id, record);
        sendJson(res, 200, { data: publicSession(record) });
        return;
      }

      if (pathname === "/api/session" && method === "GET") {
        const directory = parsed.searchParams.get("directory");
        let list = [...sessions.values()];
        if (directory !== null) list = list.filter((s) => s.location.directory === directory);
        sendJson(res, 200, {
          data: list.map(publicSession),
          cursor: { previous: null, next: null },
        });
        return;
      }

      if (pathname === "/api/session/active" && method === "GET") {
        const data: Record<string, { type: "running" }> = {};
        for (const record of sessions.values()) {
          if (record.status === "busy") data[record.id] = { type: "running" };
        }
        sendJson(res, 200, { data });
        return;
      }

      const sessionMatch = /^\/api\/session\/([^/]+)(?:\/(prompt|message|interrupt))?$/.exec(pathname);
      if (sessionMatch) {
        const id = decodeURIComponent(sessionMatch[1]);
        const action = sessionMatch[2];
        const record = sessions.get(id);

        if (!action && method === "GET") {
          if (!record) {
            notFound(res, id);
            return;
          }
          sendJson(res, 200, { data: publicSession(record) });
          return;
        }

        if (action === "prompt" && method === "POST") {
          if (!record) {
            notFound(res, id);
            return;
          }
          if (opts.failPrompt !== undefined) {
            sendJson(res, opts.failPrompt, {
              _tag: "InvalidRequestError",
              message: "fake prompt failure",
            });
            return;
          }
          const text = typeof json.text === "string" ? json.text : "";
          const now = Date.now();
          const userMessage: Record<string, unknown> = {
            id: nextId("msg"),
            type: "user",
            text,
            time: { created: now },
          };
          record.messages.push(userMessage);
          record.status = "busy";
          record.outcome = undefined;
          record.time = { ...record.time, updated: now };
          const timer = setTimeout(() => {
            timers.delete(timer);
            if (record.status !== "busy") return;
            const done = Date.now();
            record.messages.push({
              id: nextId("msg"),
              type: "assistant",
              time: { created: done, completed: done + 1 },
              agent: record.agent ?? "build",
              model: record.model ?? { id: "test-model", providerID: "test" },
              content: [{ type: "text", text: `echo: ${text}` }],
            });
            record.status = "idle";
            record.outcome = "succeeded";
            record.time = { ...record.time, updated: done };
          }, busyMs);
          timer.unref?.();
          timers.add(timer);
          sendJson(res, 200, {
            data: {
              id: nextId("msg"),
              sessionID: id,
              time: { created: now },
              type: "user",
              payload: { text },
              delivery: "steer",
            },
          });
          return;
        }

        if (action === "message" && method === "GET") {
          if (!record) {
            notFound(res, id);
            return;
          }
          // Like the real server: one first page of limit messages (default 50, 1..200),
          // oldest first for order=asc (the default) and newest first for order=desc.
          const limitRaw = parsed.searchParams.get("limit");
          const orderRaw = parsed.searchParams.get("order");
          const limit = limitRaw === null ? 50 : /^\d+$/.test(limitRaw) ? Number(limitRaw) : NaN;
          if (!(limit >= 1 && limit <= 200) || (orderRaw !== null && orderRaw !== "asc" && orderRaw !== "desc")) {
            sendJson(res, 400, { _tag: "InvalidRequestError", message: "Invalid query", kind: "Query" });
            return;
          }
          const ordered = orderRaw === "desc" ? record.messages.slice().reverse() : record.messages.slice();
          const data = ordered.slice(0, limit);
          const next = ordered.length > limit ? "fake-cursor-next" : null;
          sendJson(res, 200, { data, cursor: { previous: null, next } });
          return;
        }

        if (action === "interrupt" && method === "POST") {
          if (!record) {
            notFound(res, id);
            return;
          }
          const wasBusy = record.status === "busy";
          if (wasBusy) {
            record.status = "idle";
            record.outcome = "interrupted";
          }
          sendJson(res, 200, { interrupted: wasBusy });
          return;
        }
      }

      sendJson(res, 404, { _tag: "NotFoundError", message: "Not found" });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    setStatus(id: string, state: FakeSessionState): void {
      const record = sessions.get(id);
      if (!record) throw new Error(`Unknown fake session: ${id}`);
      record.status = state;
      if (state === "error") record.outcome = "failed";
    },
    addMessages(id: string, msgs: FakeMessage[]): void {
      const record = sessions.get(id);
      if (!record) throw new Error(`Unknown fake session: ${id}`);
      for (const msg of msgs) {
        record.messages.push({
          id: msg.id ?? nextId("msg"),
          time: msg.time ?? { created: Date.now() },
          ...msg,
        });
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
