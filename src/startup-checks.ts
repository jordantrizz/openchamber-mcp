import type { Config } from "./config.js";
import {
  HEALTH_COMMAND_TIMEOUT_MS,
  checkGh,
  checkOpenCode,
  checkProjectsDir,
  redactUrl,
  scrubSecrets,
} from "./health.js";
import { createOpenCodeClient, type OpenCodeClient } from "./opencode/client.js";

export type StartupCheckStatus = "OK" | "WARN" | "FAIL" | "SKIP";

export interface StartupCheckResult {
  id: string;
  status: StartupCheckStatus;
  message: string;
}

export interface StartupChecksOptions {
  opencode?: OpenCodeClient;
  timeoutMs?: number;
  write?: (line: string) => void;
}

function formatUidGid(uid: number | undefined, gid: number | undefined): string {
  if (uid === undefined || gid === undefined) return "unknown";
  return `${uid}:${gid}`;
}

function classifyFetchFailure(err: unknown): { reason: "connection-refused" | "timeout" | "network"; message: string } {
  const failure = err as { name?: string; message?: string; code?: string; cause?: unknown };
  const cause =
    typeof failure?.cause === "object" && failure.cause !== null
      ? (failure.cause as { code?: string })
      : undefined;
  const code =
    typeof failure?.code === "string"
      ? failure.code
      : typeof cause?.code === "string"
        ? cause.code
        : undefined;
  if (
    failure?.name === "TimeoutError" ||
    failure?.name === "AbortError" ||
    code === "ETIMEDOUT" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT"
  ) {
    return { reason: "timeout", message: "request timed out" };
  }
  if (code === "ECONNREFUSED") {
    return { reason: "connection-refused", message: "connection refused" };
  }
  return {
    reason: "network",
    message: err instanceof Error ? err.message : String(err),
  };
}

async function projectsCheck(config: Config): Promise<StartupCheckResult> {
  const p = await checkProjectsDir(config);
  const running = formatUidGid(p.runningUid, p.runningGid);
  const owner = formatUidGid(p.ownerUid, p.ownerGid);
  if (p.error === "not a directory") {
    return {
      id: "projects",
      status: "FAIL",
      message: `${p.path} is not a directory (running uid:gid ${running}; folder owner uid:gid ${owner})`,
    };
  }
  if (!p.exists) {
    const detail = p.error ? ` (${p.error})` : "";
    return {
      id: "projects",
      status: "FAIL",
      message: `${p.path} does not exist or is not readable (running uid:gid ${running})${detail}; check PROJECTS_DIR`,
    };
  }
  if (!p.writable) {
    return {
      id: "projects",
      status: "FAIL",
      message: `${p.path} is not writable (running uid:gid ${running}; folder owner uid:gid ${owner}); check HOST_UID/HOST_GID and PROJECTS_DIR permissions`,
    };
  }
  return { id: "projects", status: "OK", message: `${p.path} is writable` };
}

async function opencodeCheck(
  config: Config,
  opencode: OpenCodeClient,
  timeoutMs: number,
): Promise<StartupCheckResult> {
  const h = await checkOpenCode(config, opencode);
  if (h.ok) {
    const version = h.version ? `v${h.version} ` : "";
    return { id: "opencode", status: "OK", message: `${version}at ${h.url}` };
  }
  if (h.status === 401) {
    return {
      id: "opencode",
      status: "FAIL",
      message: `HTTP 401 bad credentials at ${h.url} (check OPENCODE_SERVER_USERNAME / OPENCODE_SERVER_PASSWORD or OPENCODE_TOKEN)`,
    };
  }
  if (h.reason === "connection-refused") {
    return {
      id: "opencode",
      status: "FAIL",
      message: `connection refused at ${h.url} (is OPENCODE_URL's port right?)`,
    };
  }
  if (h.reason === "timeout") {
    return {
      id: "opencode",
      status: "FAIL",
      message: `timed out after ${timeoutMs} ms at ${h.url} (check OPENCODE_URL)`,
    };
  }
  if (h.status !== undefined) {
    return {
      id: "opencode",
      status: "FAIL",
      message: `HTTP ${h.status} at ${h.url}${h.error ? ` (${h.error})` : ""}`,
    };
  }
  return {
    id: "opencode",
    status: "FAIL",
    message: `unreachable at ${h.url}${h.error ? ` (${h.error})` : ""}`,
  };
}

async function githubCheck(config: Config, timeoutMs: number): Promise<StartupCheckResult> {
  const gh = await checkGh(config, { timeoutMs });
  if (!gh.ok) {
    return { id: "github", status: "FAIL", message: "gh executable not found (set GH_BIN or install gh)" };
  }
  if (!config.ghToken) {
    return { id: "github", status: "WARN", message: "GH_TOKEN not set; gh auth status not checked" };
  }
  if (!gh.authenticated) {
    return {
      id: "github",
      status: "FAIL",
      message: `GH_TOKEN rejected by gh auth status${gh.error ? ` (${gh.error})` : ""}`,
    };
  }
  return { id: "github", status: "OK", message: `as ${gh.login ?? "unknown login"}` };
}

async function openchamberCheck(config: Config, timeoutMs: number): Promise<StartupCheckResult> {
  const rawUrl = config.openchamberUrl;
  const token = config.openchamberToken;
  if (!rawUrl && !token) {
    return {
      id: "openchamber",
      status: "SKIP",
      message: "registration off (OPENCHAMBER_URL and OPENCHAMBER_TOKEN not set)",
    };
  }
  if (rawUrl && !token) {
    return {
      id: "openchamber",
      status: "WARN",
      message: "OPENCHAMBER_URL is set but OPENCHAMBER_TOKEN is not; registration off",
    };
  }
  if (!rawUrl && token) {
    return {
      id: "openchamber",
      status: "WARN",
      message: "OPENCHAMBER_TOKEN is set but OPENCHAMBER_URL is not; registration off",
    };
  }
  const base = rawUrl!.replace(/\/+$/, "");
  const displayUrl = redactUrl(base);
  try {
    const res = await fetch(`${base}/api/config/settings`, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.arrayBuffer().catch(() => undefined);
    if (res.status === 401 || res.status === 403) {
      return {
        id: "openchamber",
        status: "WARN",
        message: `reachable at ${displayUrl} but token rejected (HTTP ${res.status})`,
      };
    }
    if (res.status >= 500) {
      return {
        id: "openchamber",
        status: "WARN",
        message: `reachable at ${displayUrl} but answered HTTP ${res.status}`,
      };
    }
    return { id: "openchamber", status: "OK", message: `reachable at ${displayUrl} (HTTP ${res.status})` };
  } catch (err) {
    const failure = classifyFetchFailure(err);
    if (failure.reason === "timeout") {
      return {
        id: "openchamber",
        status: "FAIL",
        message: `timed out after ${timeoutMs} ms at ${displayUrl}`,
      };
    }
    if (failure.reason === "connection-refused") {
      return {
        id: "openchamber",
        status: "FAIL",
        message: `connection refused at ${displayUrl} (is OPENCHAMBER_URL's port right?)`,
      };
    }
    return {
      id: "openchamber",
      status: "FAIL",
      message: `unreachable at ${displayUrl}${failure.message ? ` (${scrubSecrets(failure.message, config)})` : ""}`,
    };
  }
}

function ownersCheck(config: Config): StartupCheckResult {
  if (config.allowedOwners.length === 0) {
    return {
      id: "owners",
      status: "WARN",
      message: "ALLOWED_OWNERS is empty: any GitHub owner may be cloned",
    };
  }
  return {
    id: "owners",
    status: "OK",
    message: `restricted to ${config.allowedOwners.join(", ")}`,
  };
}

function httpCheck(config: Config): StartupCheckResult {
  if (config.transport !== "http") {
    return { id: "http", status: "SKIP", message: "stdio transport (MCP_HTTP_TOKEN not required)" };
  }
  if (!config.httpToken) {
    return { id: "http", status: "FAIL", message: "MCP_HTTP_TOKEN is not set in HTTP mode" };
  }
  return { id: "http", status: "OK", message: "MCP_HTTP_TOKEN is set" };
}

export async function collectStartupChecks(
  config: Config,
  options: StartupChecksOptions = {},
): Promise<StartupCheckResult[]> {
  const timeoutMs = options.timeoutMs ?? HEALTH_COMMAND_TIMEOUT_MS;
  const opencode =
    options.opencode ?? createOpenCodeClient(config, fetch, { timeoutMs });
  return await Promise.all([
    projectsCheck(config),
    opencodeCheck(config, opencode, timeoutMs),
    githubCheck(config, timeoutMs),
    openchamberCheck(config, timeoutMs),
    Promise.resolve(ownersCheck(config)),
    Promise.resolve(httpCheck(config)),
  ]);
}

export async function runStartupChecks(
  config: Config,
  options: StartupChecksOptions = {},
): Promise<StartupCheckResult[]> {
  if (!config.startupChecks) return [];
  const results = await collectStartupChecks(config, options);
  const counts: Record<StartupCheckStatus, number> = { OK: 0, WARN: 0, FAIL: 0, SKIP: 0 };
  for (const result of results) counts[result.status] += 1;
  const write =
    options.write ??
    ((line: string): void => {
      process.stderr.write(`${line}\n`);
    });
  for (const result of results) {
    const suffix = result.message ? ` ${result.message}` : "";
    write(scrubSecrets(`startup check: ${result.id} ${result.status}${suffix}`, config));
  }
  write(
    `startup checks: ${counts.OK} ok, ${counts.WARN} warn, ${counts.FAIL} fail, ${counts.SKIP} skip`,
  );
  return results;
}
