import type { Config } from "./config.js";

export type OpenChamberRegistration =
  | { status: "registered"; directory: string }
  | { status: "not_configured"; reason: string }
  | { status: "trust_required"; directory: string; reason: string }
  | { status: "failed"; reason: string; statusCode?: number };

export interface RegisterSessionDirectoryInput {
  sessionId: string;
  directory: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function scrub(text: string, token: string): string {
  return text.split(token).join("***");
}

export async function registerSessionDirectory(
  config: Config,
  input: RegisterSessionDirectoryInput,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenChamberRegistration> {
  const base = config.openchamberUrl?.replace(/\/+$/, "");
  const token = config.openchamberToken;
  if (!base || !token) {
    return {
      status: "not_configured",
      reason:
        "OpenChamber registration was not done: set OPENCHAMBER_URL and OPENCHAMBER_TOKEN, or add the folder in the OpenChamber UI",
    };
  }

  try {
    const res = await fetchImpl(`${base}/api/projects/session-directory`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sessionId: input.sessionId, directory: input.directory }),
      signal: AbortSignal.timeout(15000),
    });

    const text = await res.text();
    let body: unknown;
    try {
      body = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }

    if (res.status === 403 && isRecord(body) && body.code === "opencode_trust_required") {
      const directory = typeof body.directory === "string" ? body.directory : input.directory;
      return {
        status: "trust_required",
        directory,
        reason: `OpenChamber registration was not done: folder ${directory} needs to be trusted in OpenChamber before it can be registered`,
      };
    }

    if (!res.ok) {
      return {
        status: "failed",
        statusCode: res.status,
        reason: `OpenChamber registration was not done: OpenChamber answered HTTP ${res.status}`,
      };
    }

    const directory =
      isRecord(body) && typeof body.directory === "string" ? body.directory : input.directory;
    return { status: "registered", directory };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: "failed",
      reason: `OpenChamber registration was not done: ${scrub(message, token)}`,
    };
  }
}
