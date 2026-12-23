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

export interface OpenChamberWorktreeRow {
  head: string;
  name: string;
  branch: string;
  path: string;
  prunable?: boolean;
  title?: string;
  pinnedAt?: number;
  pinList?: string;
}

export interface WorktreeCreateRequest {
  mode?: "new" | "existing";
  worktreeName: string;
  branchName?: string;
  startRef?: string;
  taskTitle?: string;
}

export interface WorktreeValidationError {
  code: string;
  message: string;
}

export interface WorktreeValidation {
  ok: boolean;
  errors: WorktreeValidationError[];
  resolved?: { mode?: string; localBranch?: string | null };
}

export interface WorktreePreview {
  name: string;
  branch: string;
  path: string;
}

export interface CreatedWorktree {
  head: string;
  name: string;
  branch: string;
  path: string;
  directoryCreated?: boolean;
  branchCreated?: boolean;
  bootstrapStatus?: unknown;
}

export class OpenChamberError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly detail?: string;

  constructor(message: string, opts: { status?: number; code?: string; detail?: string } = {}) {
    super(message);
    this.name = "OpenChamberError";
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.code !== undefined) this.code = opts.code;
    if (opts.detail !== undefined) this.detail = opts.detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function scrub(text: string, token: string): string {
  return text.split(token).join("***");
}

async function openChamberRequest(
  config: Config,
  method: string,
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const base = config.openchamberUrl?.replace(/\/+$/, "");
  const token = config.openchamberToken;
  if (!base || !token) {
    throw new OpenChamberError("OpenChamber is not configured: set OPENCHAMBER_URL and OPENCHAMBER_TOKEN");
  }
  const headers: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${token}`,
  };
  let payload: string | undefined;
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetchImpl(`${base}${path}`, {
      method,
      headers,
      ...(payload !== undefined ? { body: payload } : {}),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new OpenChamberError(scrub(`${method} ${path} failed: ${message}`, token));
  }
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text.length > 0 ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!res.ok) {
    const detail = isRecord(parsed) && typeof parsed.error === "string"
      ? scrub(parsed.error, token).replace(/\s+/g, " ").trim().slice(0, 300)
      : undefined;
    const code = isRecord(parsed) && typeof parsed.code === "string" ? parsed.code : undefined;
    const suffix = detail && detail.length > 0 ? ` ${detail}` : "";
    throw new OpenChamberError(`${method} ${path} failed: ${res.status}${suffix}`, {
      status: res.status,
      ...(code !== undefined ? { code } : {}),
      ...(detail !== undefined ? { detail } : {}),
    });
  }
  if (parsed === undefined && text.length > 0) {
    throw new OpenChamberError(`${method} ${path} failed: invalid JSON response`, { status: res.status });
  }
  return parsed;
}

function worktreeBody(input: WorktreeCreateRequest, includeTaskTitle: boolean): Record<string, unknown> {
  return {
    mode: input.mode ?? "new",
    worktreeName: input.worktreeName,
    ...(input.branchName !== undefined ? { branchName: input.branchName } : {}),
    ...(input.startRef !== undefined ? { startRef: input.startRef } : {}),
    ...(includeTaskTitle && input.taskTitle !== undefined ? { taskTitle: input.taskTitle } : {}),
  };
}

export async function listWorktrees(
  config: Config,
  directory: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenChamberWorktreeRow[]> {
  const response = await openChamberRequest(
    config,
    "GET",
    `/api/git/worktrees?directory=${encodeURIComponent(directory)}`,
    undefined,
    fetchImpl,
  );
  if (!Array.isArray(response)) {
    throw new OpenChamberError("OpenChamber returned an invalid worktree list");
  }
  return response.flatMap((raw) => {
    if (
      !isRecord(raw) ||
      typeof raw.head !== "string" ||
      typeof raw.name !== "string" ||
      typeof raw.branch !== "string" ||
      typeof raw.path !== "string"
    ) {
      return [];
    }
    return [{
      head: raw.head,
      name: raw.name,
      branch: raw.branch,
      path: raw.path,
      ...(typeof raw.prunable === "boolean" ? { prunable: raw.prunable } : {}),
      ...(typeof raw.title === "string" ? { title: raw.title } : {}),
      ...(typeof raw.pinnedAt === "number" ? { pinnedAt: raw.pinnedAt } : {}),
      ...(typeof raw.pinList === "string" ? { pinList: raw.pinList } : {}),
    }];
  });
}

export async function validateWorktreeCreate(
  config: Config,
  directory: string,
  input: WorktreeCreateRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<WorktreeValidation> {
  const response = await openChamberRequest(
    config,
    "POST",
    `/api/git/worktrees/validate?directory=${encodeURIComponent(directory)}`,
    worktreeBody(input, false),
    fetchImpl,
  );
  if (!isRecord(response) || typeof response.ok !== "boolean") {
    throw new OpenChamberError("OpenChamber returned an invalid worktree validation response");
  }
  const rawErrors = Array.isArray(response.errors) ? response.errors : [];
  const errors: WorktreeValidationError[] = [];
  for (const raw of rawErrors) {
    if (isRecord(raw) && typeof raw.code === "string" && typeof raw.message === "string") {
      errors.push({ code: raw.code, message: raw.message });
    }
  }
  const resolved = isRecord(response.resolved)
    ? {
        ...(typeof response.resolved.mode === "string" ? { mode: response.resolved.mode } : {}),
        ...(typeof response.resolved.localBranch === "string" || response.resolved.localBranch === null
          ? { localBranch: response.resolved.localBranch }
          : {}),
      }
    : undefined;
  return {
    ok: response.ok,
    errors,
    ...(resolved !== undefined ? { resolved } : {}),
  };
}

export async function previewWorktreeCreate(
  config: Config,
  directory: string,
  input: WorktreeCreateRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<WorktreePreview> {
  const response = await openChamberRequest(
    config,
    "POST",
    `/api/git/worktrees/preview?directory=${encodeURIComponent(directory)}`,
    worktreeBody(input, false),
    fetchImpl,
  );
  if (
    !isRecord(response) ||
    typeof response.name !== "string" ||
    typeof response.branch !== "string" ||
    typeof response.path !== "string"
  ) {
    throw new OpenChamberError("OpenChamber returned an invalid worktree preview response");
  }
  return { name: response.name, branch: response.branch, path: response.path };
}

export async function createWorktree(
  config: Config,
  directory: string,
  input: WorktreeCreateRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<CreatedWorktree> {
  const response = await openChamberRequest(
    config,
    "POST",
    `/api/git/worktrees?directory=${encodeURIComponent(directory)}`,
    worktreeBody(input, true),
    fetchImpl,
  );
  if (
    !isRecord(response) ||
    typeof response.head !== "string" ||
    typeof response.name !== "string" ||
    typeof response.branch !== "string" ||
    typeof response.path !== "string"
  ) {
    throw new OpenChamberError("OpenChamber returned an invalid worktree create response");
  }
  return {
    head: response.head,
    name: response.name,
    branch: response.branch,
    path: response.path,
    ...(typeof response.directoryCreated === "boolean" ? { directoryCreated: response.directoryCreated } : {}),
    ...(typeof response.branchCreated === "boolean" ? { branchCreated: response.branchCreated } : {}),
    ...(response.bootstrapStatus !== undefined ? { bootstrapStatus: response.bootstrapStatus } : {}),
  };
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
