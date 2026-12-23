import { OpenCodeError, } from "./types.js";
function isRecord(value) {
    return typeof value === "object" && value !== null;
}
function scrub(text, config) {
    let out = text;
    if (config.opencodePassword)
        out = out.split(config.opencodePassword).join("***");
    if (config.opencodeToken)
        out = out.split(config.opencodeToken).join("***");
    return out;
}
function isoFromMs(value) {
    return typeof value === "number" && Number.isFinite(value) ? new Date(value).toISOString() : undefined;
}
function parseModel(model) {
    const slash = model.indexOf("/");
    if (slash <= 0 || slash === model.length - 1) {
        throw new Error(`model must be provider/model, got "${model}"`);
    }
    return { providerID: model.slice(0, slash), id: model.slice(slash + 1) };
}
function modelString(raw) {
    if (!isRecord(raw) || typeof raw.providerID !== "string" || typeof raw.id !== "string")
        return {};
    const model = `${raw.providerID}/${raw.id}`;
    return { model, ...(typeof raw.variant === "string" ? { variant: raw.variant } : {}) };
}
function mapSession(raw) {
    if (!isRecord(raw) || typeof raw.id !== "string") {
        throw new Error("OpenCode returned a session without an id");
    }
    const location = isRecord(raw.location) ? raw.location : {};
    const time = isRecord(raw.time) ? raw.time : {};
    const directory = typeof location.directory === "string" ? location.directory : "";
    const createdAt = isoFromMs(time.created);
    const updatedAt = isoFromMs(time.updated);
    const model = modelString(raw.model);
    return {
        id: raw.id,
        ...(typeof raw.title === "string" ? { title: raw.title } : {}),
        directory,
        ...(createdAt !== undefined ? { createdAt } : {}),
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...(typeof raw.agent === "string" ? { agent: raw.agent } : {}),
        ...model,
    };
}
function toolOutput(state) {
    if (!isRecord(state))
        return undefined;
    if (Array.isArray(state.content)) {
        const texts = [];
        for (const item of state.content) {
            if (isRecord(item) && typeof item.text === "string")
                texts.push(item.text);
        }
        if (texts.length > 0)
            return texts.join("\n");
    }
    if (typeof state.output === "string")
        return state.output;
    if (isRecord(state.error) && typeof state.error.message === "string")
        return state.error.message;
    return undefined;
}
function mapMessage(raw) {
    if (!isRecord(raw) || typeof raw.id !== "string")
        return undefined;
    const type = typeof raw.type === "string" ? raw.type : "unknown";
    const time = isRecord(raw.time) ? raw.time : {};
    const createdAt = isoFromMs(time.created);
    const parts = [];
    if (type === "user") {
        parts.push({ type: "text", text: typeof raw.text === "string" ? raw.text : "" });
    }
    else if (type === "assistant" && Array.isArray(raw.content)) {
        for (const item of raw.content) {
            if (!isRecord(item))
                continue;
            const partType = typeof item.type === "string" ? item.type : "unknown";
            if (partType === "text") {
                parts.push({ type: "text", text: typeof item.text === "string" ? item.text : "" });
            }
            else if (partType === "tool") {
                const output = toolOutput(item.state);
                parts.push({
                    type: "tool",
                    ...(typeof item.name === "string" ? { tool: item.name } : {}),
                    ...(output !== undefined ? { output } : {}),
                });
            }
            else {
                parts.push({
                    type: partType,
                    ...(typeof item.text === "string" ? { text: item.text } : {}),
                });
            }
        }
    }
    else if (typeof raw.text === "string") {
        parts.push({ type: "text", text: raw.text });
    }
    return {
        id: raw.id,
        role: type,
        ...(createdAt !== undefined ? { createdAt } : {}),
        parts,
    };
}
export class OpenCodeV2Client {
    config;
    fetchImpl;
    timeoutMs;
    baseUrl;
    constructor(config, fetchImpl = fetch, options = {}) {
        this.config = config;
        this.fetchImpl = fetchImpl;
        this.timeoutMs = options.timeoutMs ?? 15000;
        this.baseUrl = config.opencodeUrl.replace(/\/+$/, "");
    }
    authHeaders() {
        const headers = { accept: "application/json" };
        if (this.config.opencodePassword) {
            const basic = Buffer.from(`${this.config.opencodeUsername}:${this.config.opencodePassword}`).toString("base64");
            headers.authorization = `Basic ${basic}`;
        }
        else if (this.config.opencodeToken) {
            headers.authorization = `Bearer ${this.config.opencodeToken}`;
        }
        return headers;
    }
    async requestJson(method, path, body) {
        const headers = this.authHeaders();
        let payload;
        if (body !== undefined) {
            headers["content-type"] = "application/json";
            payload = JSON.stringify(body);
        }
        let res;
        try {
            res = await this.fetchImpl(`${this.baseUrl}${path}`, {
                method,
                headers,
                ...(payload !== undefined ? { body: payload } : {}),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw new Error(scrub(`${method} ${path} failed: ${message}`, this.config));
        }
        const text = await res.text();
        if (!res.ok) {
            const short = scrub(text, this.config).replace(/\s+/g, " ").trim().slice(0, 300);
            throw new OpenCodeError(res.status, `${method} ${path} failed: ${res.status}${short.length > 0 ? ` ${short}` : ""}`);
        }
        if (text.length === 0)
            return undefined;
        try {
            return JSON.parse(text);
        }
        catch {
            throw new OpenCodeError(res.status, `${method} ${path} failed: invalid JSON response`);
        }
    }
    async health() {
        try {
            const res = await this.fetchImpl(`${this.baseUrl}/api/info`, {
                method: "GET",
                headers: this.authHeaders(),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            let body;
            try {
                body = await res.json();
            }
            catch {
                body = undefined;
            }
            if (!res.ok) {
                const message = isRecord(body) && typeof body.message === "string"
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
        }
        catch (err) {
            const failure = err;
            const cause = isRecord(failure?.cause) ? failure.cause : undefined;
            const code = typeof failure?.code === "string"
                ? failure.code
                : typeof cause?.code === "string"
                    ? cause.code
                    : undefined;
            const timedOut = failure?.name === "TimeoutError" ||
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
    async createSession(input) {
        const body = {
            location: { directory: input.directory },
        };
        if (input.title !== undefined)
            body.title = input.title;
        if (input.agent !== undefined)
            body.agent = input.agent;
        if (input.model !== undefined)
            body.model = parseModel(input.model);
        if (input.lead === true)
            body.metadata = { openchamber: { lead: { at: Date.now() } } };
        const response = await this.requestJson("POST", "/api/session", body);
        if (!isRecord(response))
            throw new Error("OpenCode returned an empty create-session response");
        return mapSession(response.data);
    }
    async listSessions(input = {}) {
        let path = "/api/session";
        if (input.directory !== undefined) {
            path += `?directory=${encodeURIComponent(input.directory)}`;
        }
        const response = await this.requestJson("GET", path);
        const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
        return data.map(mapSession);
    }
    async sendPrompt(id, input) {
        // The v2 prompt body carries only text; agent and model are set on POST /api/session.
        await this.requestJson("POST", `/api/session/${encodeURIComponent(id)}/prompt`, {
            text: input.text,
        });
    }
    async getStatus(id) {
        const active = await this.requestJson("GET", "/api/session/active");
        const data = isRecord(active) && isRecord(active.data) ? active.data : {};
        const entry = data[id];
        const busy = isRecord(entry) && entry.type === "running";
        let info = {};
        try {
            const record = await this.requestJson("GET", `/api/session/${encodeURIComponent(id)}`);
            info = isRecord(record) && isRecord(record.data) ? record.data : {};
        }
        catch (err) {
            if (!busy)
                throw err;
        }
        const model = modelString(info.model);
        const meta = {
            ...(typeof info.agent === "string" ? { agent: info.agent } : {}),
            ...model,
        };
        if (busy)
            return { id, state: "busy", detail: "running", ...meta };
        if (info.outcome === "failed")
            return { id, state: "error", detail: "failed", ...meta };
        return {
            id,
            state: "idle",
            ...(typeof info.outcome === "string" ? { detail: info.outcome } : {}),
            ...meta,
        };
    }
    async getMessagesPage(id, input = {}) {
        const params = new URLSearchParams();
        if (input.cursor !== undefined)
            params.set("cursor", input.cursor);
        else
            params.set("order", "desc");
        if (input.limit !== undefined)
            params.set("limit", String(input.limit));
        const path = `/api/session/${encodeURIComponent(id)}/message?${params.toString()}`;
        const response = await this.requestJson("GET", path);
        const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
        const messages = [];
        for (const raw of data) {
            const message = mapMessage(raw);
            if (message)
                messages.push(message);
        }
        const cursor = isRecord(response) && isRecord(response.cursor) ? response.cursor : {};
        const next = typeof cursor.next === "string" ? cursor.next : undefined;
        return { messages: messages.reverse(), ...(next !== undefined ? { next } : {}) };
    }
    async getMessages(id, input = {}) {
        return (await this.getMessagesPage(id, input)).messages;
    }
    locationPath(path, directory) {
        return directory === undefined ? path : `${path}?location[directory]=${encodeURIComponent(directory)}`;
    }
    async getMessage(id, messageId) {
        const response = await this.requestJson("GET", `/api/session/${encodeURIComponent(id)}/message/${encodeURIComponent(messageId)}`);
        const raw = isRecord(response) ? response.data : undefined;
        const message = mapMessage(raw);
        if (!message)
            throw new Error("OpenCode returned an empty message response");
        return message;
    }
    async listAgents(input = {}) {
        const response = await this.requestJson("GET", this.locationPath("/api/agent", input.directory));
        const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
        return data.flatMap((raw) => {
            if (!isRecord(raw) || typeof raw.id !== "string")
                return [];
            const model = modelString(raw.model).model;
            return [{
                    id: raw.id,
                    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
                    ...(typeof raw.description === "string" ? { description: raw.description } : {}),
                    ...(typeof raw.mode === "string" ? { mode: raw.mode } : {}),
                    ...(typeof raw.hidden === "boolean" ? { hidden: raw.hidden } : {}),
                    ...(model !== undefined ? { model } : {}),
                }];
        });
    }
    async listModels(input = {}) {
        const response = await this.requestJson("GET", this.locationPath("/api/model", input.directory));
        const data = isRecord(response) && Array.isArray(response.data) ? response.data : [];
        return data.flatMap((raw) => {
            if (!isRecord(raw) || typeof raw.providerID !== "string" || typeof raw.modelID !== "string")
                return [];
            const limit = isRecord(raw.limit) && typeof raw.limit.context === "number" ? raw.limit.context : undefined;
            return [{
                    model: `${raw.providerID}/${raw.modelID}`,
                    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
                    ...(limit !== undefined ? { context: limit } : {}),
                }];
        });
    }
    async getDefaultModel(input = {}) {
        const response = await this.requestJson("GET", this.locationPath("/api/model/default", input.directory));
        const data = isRecord(response) ? response.data : undefined;
        return modelString(data).model;
    }
    async abort(id) {
        await this.requestJson("POST", `/api/session/${encodeURIComponent(id)}/interrupt`);
    }
}
