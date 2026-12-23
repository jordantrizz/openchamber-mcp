import type { Config } from "../config.js";
import {
  OpenCodeError,
  type CreateSessionInput,
  type MessagePart,
  type OpenCodeClient,
  type OpenCodeHealth,
  type PromptInput,
  type SessionInfo,
  type SessionMessage,
  type SessionStatus,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function scrub(text: string, config: Config): string {
  let out = text;
  if (config.opencodePassword) out = out.split(config.opencodePassword).join("***");
  if (config.opencodeToken) out = out.split(config.opencodeToken).join("***");
  return out;
}

function isoFromMs(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value).toISOString() : undefined;
}

function parseModel(model: string): { providerID: string; id: string } {
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) {
    throw new Error(`model must be provider/model, got "${model}"`);
  }
  return { providerID: model.slice(0, slash), id: model.slice(slash + 1) };
}

function mapSession(raw: unknown): SessionInfo {
  if (!isRecord(raw) || typeof raw.id !== "string") {
    throw new Error("OpenCode returned a session without an id");
  }
  const location = isRecord(raw.location) ? raw.location : {};
  const time = isRecord(raw.time) ? raw.time : {};
  const directory = typeof location.directory === "string" ? location.directory : "";
  const createdAt = isoFromMs(time.created);
  const updatedAt = isoFromMs(time.updated);
  return {
    id: raw.id,
    ...(typeof raw.title === "string" ? { title: raw.title } : {}),
    directory,
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

function toolOutput(state: unknown): string | undefined {
  if (!isRecord(state)) return undefined;
  if (Array.isArray(state.content)) {
    const texts: string[] = [];
    for (const item of state.content) {
      if (isRecord(item) && typeof item.text === "string") texts.push(item.text);
    }
    if (texts.length > 0) return texts.join("\n");
  }
  if (typeof state.output === "string") return state.output;
  if (isRecord(state.error) && typeof state.error.message === "string") return state.error.message;
  return undefined;
}

function mapMessage(raw: unknown): SessionMessage | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string") return undefined;
  const type = typeof raw.type === "string" ? raw.type : "unknown";
  const time = isRecord(raw.time) ? raw.time : {};
  const createdAt = isoFromMs(time.created);
  const parts: MessagePart[] = [];

  if (type === "user") {
    parts.push({ type: "text", text: typeof raw.text === "string" ? raw.text : "" });
  } else if (type === "assistant" && Array.isArray(raw.content)) {
    for (const item of raw.content) {
      if (!isRecord(item)) continue;
      const partType = typeof item.type === "string" ? item.type : "unknown";
      if (partType === "text") {
        parts.push({ type: "text", text: typeof item.text === "string" ? item.text : "" });
      } else if (partType === "tool") {
        const output = toolOutput(item.state);
        parts.push({
          type: "tool",
          ...(typeof item.name === "string" ? { tool: item.name } : {}),
          ...(output !== undefined ? { output } : {}),
        });
      } else {
        parts.push({
          type: partType,
          ...(typeof item.text === "string" ? { text: item.text } : {}),
        });
      }
    }
  } else if (typeof raw.text === "string") {
    parts.push({ type: "text", text: raw.text });
  }

  return {
    id: raw.id,
    role: type,
    ...(createdAt !== undefined ? { createdAt } : {}),
    parts,
  };
}

export interface OpenCodeV2ClientOptions {
  timeoutMs?: number;
}

export class OpenCodeV2Client implements OpenCodeClient {
  private readonly config: Config;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(config: Config, fetchImpl: typeof fetch = fetch, options: OpenCodeV2ClientOptions = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.baseUrl = config.opencodeUrl.replace(/\/+$/, "");
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.config.opencodePassword) {
      const basic = Buffer.from(
        `${this.config.opencodeUsername}:${this.config.opencodePassword}`,
      ).toString("base64");
      headers.authorization = `Basic ${basic}`;
    } else if (this.config.opencodeToken) {
      headers.authorization = `Bearer ${this.config.opencodeToken}`;
    }
    return headers;
  }

  private async requestJson(method: string, path: string, body?: unknown): Promise<unknown> {
    const headers = this.authHeaders();
    let payload: string | undefined;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(payload !== undefined ? { body: payload } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(scrub(`${method} ${path} failed: ${message}`, this.config));
    }

    const text = await res.text();
    if (!res.ok) {
      const short = scrub(text, this.config).replace(/\s+/g, " ").trim().slice(0, 300);
      throw new OpenCodeError(
        res.status,
        `${method} ${path} failed: ${res.status}${short.length > 0 ? ` ${short}` : ""}`,
      );
    }
    if (text.length === 0) return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new OpenCodeError(res.status, `${method} ${path} failed: invalid JSON response`);
    }
  }

  async health(): Promise<OpenCodeHealth> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/api/info`, {
        method: "GET",
        headers: this.authHeaders(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      if (!res.ok) {
        const message =
          isRecord(body) && typeof body.message === "string"
            ? body.message
            : `OpenCode responded with HTTP ${res.status}`;
        return { ok: false, status: res.status, error: scrub(message, this.config) };
      }
      const version = isRecord(body) && typeof body.version === "string" ? body.version : undefined;
      return {
        ok: true,
        status: res.status,
        ...(version !== undefined ? { version } : {}),
      };
    } catch (err) {
      const failure = err as { name?: string; message?: string; code?: string; cause?: unknown };
      const cause = isRecord(failure?.cause) ? failure.cause : undefined;
      const code =
        typeof failure?.code === "string"
          ? failure.code
          : typeof cause?.code === "string"
            ? cause.code
            : undefined;
      const timedOut =
        failure?.name === "TimeoutError" ||
        failure?.name === "AbortError" ||
        code === "ETIMEDOUT" ||
        code === "UND_ERR_CONNECT_TIMEOUT" ||
        code === "UND_ERR_HEADERS_TIMEOUT" ||
        code === "UND_ERR_BODY_TIMEOUT";
      if (timedOut) {
        return { ok: false, error: "request timed out", reason: "timeout" };
      }
      if (code === "ECONNREFUSED") {
        return { ok: false, error: "connection refused", reason: "connection-refused" };
      }
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: scrub(message, this.config), reason: "network" };
    }
  }

  async createSession(input: CreateSessionInput): Promise<SessionInfo> {
    const body: Record<string, unknown> = {
      location: { directory: input.directory },
    };
    if (input.title !== undefined) body.title = input.title;
    if (input.agent !== undefined) body.agent = input.agent;
    if (input.model !== undefined) body.model = parseModel(input.model);
    const response = await this.requestJson("POST", "/api/session", body);
    if (!isRecord(response)) throw new Error("OpenCode returned an empty create-session response");
    return mapSession(response.data);
  }

  async listSessions(input: { directory?: string } = {}): Promise<SessionInfo[]> {
    let path = "/api/session";
    if (input.directory !== undefined) {
      path += `?directory=${encodeURIComponent(input.directory)}`;
    }
    const response = await this.requestJson("GET", path);
    const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
    return data.map(mapSession);
  }

  async sendPrompt(id: string, input: PromptInput): Promise<void> {
    // The v2 prompt body carries only text; agent and model are set on POST /api/session.
    await this.requestJson("POST", `/api/session/${encodeURIComponent(id)}/prompt`, {
      text: input.text,
    });
  }

  async getStatus(id: string): Promise<SessionStatus> {
    const active = await this.requestJson("GET", "/api/session/active");
    const data = isRecord(active) && isRecord(active.data) ? active.data : {};
    const entry = data[id];
    if (isRecord(entry) && entry.type === "running") {
      return { id, state: "busy", detail: "running" };
    }
    const record = await this.requestJson("GET", `/api/session/${encodeURIComponent(id)}`);
    const info = isRecord(record) && isRecord(record.data) ? record.data : {};
    if (info.outcome === "failed") {
      return { id, state: "error", detail: "failed" };
    }
    return {
      id,
      state: "idle",
      ...(typeof info.outcome === "string" ? { detail: info.outcome } : {}),
    };
  }

  async getMessages(id: string, input: { limit?: number } = {}): Promise<SessionMessage[]> {
    // order applies to the first page only: desc returns the newest messages, so a long
    // session's latest ones are not hidden behind older pages. limit is 1..200 on the server.
    const params = new URLSearchParams({ order: "desc" });
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const path = `/api/session/${encodeURIComponent(id)}/message?${params.toString()}`;
    const response = await this.requestJson("GET", path);
    const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
    const messages: SessionMessage[] = [];
    for (const raw of data) {
      const message = mapMessage(raw);
      if (message) messages.push(message);
    }
    // Callers get oldest to newest.
    return messages.reverse();
  }

  async abort(id: string): Promise<void> {
    await this.requestJson("POST", `/api/session/${encodeURIComponent(id)}/interrupt`);
  }
}
