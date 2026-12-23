import fs from "node:fs/promises";
import path from "node:path";
import { cloneRepo } from "./clone.js";
import { git } from "./git.js";
import type { Job } from "./jobs.js";
import {
  createWorktree,
  listWorktrees,
  OpenChamberError,
  previewWorktreeCreate,
  registerSessionDirectory,
  validateWorktreeCreate,
  type WorktreeCreateRequest,
  type WorktreeValidation,
} from "./openchamber.js";
import { orgClone } from "./org-clone.js";
import { resolveInside, resolveReportedWorktree, safeName } from "./paths.js";
import { assertOwnerAllowed, parseRepo } from "./repo-spec.js";
import type { ToolContext } from "./server.js";

export interface CreateSessionOptions {
  title?: string;
  agent?: string;
  model?: string;
  prompt?: string;
  lead?: boolean;
}

export interface CreateWorktreeOptions {
  name: string;
  branch?: string;
}

export interface CreateWorktreeSessionOptions extends CreateSessionOptions {
  worktree: CreateWorktreeOptions;
}

export interface SessionWorktreeInfo {
  path: string;
  branch: string;
  baseCommit: string;
}

export interface CreateSessionResult {
  sessionId: string;
  directory: string;
  title?: string;
  agent?: string;
  model?: string;
  variant?: string;
  lead?: true;
  prompted: boolean;
  openchamber: Awaited<ReturnType<typeof registerSessionDirectory>>;
  worktree?: SessionWorktreeInfo;
}

class PromptFailureError extends Error {
  readonly sessionId: string;

  constructor(sessionId: string, message: string) {
    super(message);
    this.name = "PromptFailureError";
    this.sessionId = sessionId;
  }
}

function normalizePathForCompare(input: string): string {
  const normalized = path.normalize(input);
  if (normalized.length > 1 && (normalized.endsWith("/") || normalized.endsWith("\\"))) {
    return normalized.replace(/[\\/]+$/, "");
  }
  return normalized;
}

async function resolveExistingDirectory(directory: string, ctx: ToolContext): Promise<string> {
  const resolved = await resolveInside(ctx.config.projectsDir, directory);
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Error(`Refused: ${directory} does not exist`);
  }
  return resolved;
}

async function validateAgentAndModel(
  directory: string,
  opts: CreateSessionOptions,
  ctx: ToolContext,
): Promise<void> {
  const { deps } = ctx;
  if (opts.agent !== undefined) {
    try {
      const agents = await deps.opencode.listAgents({ directory });
      if (!agents.some((a) => a.id === opts.agent)) throw new Error(`Unknown agent "${opts.agent}"`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Unknown agent")) throw err;
    }
  }
  if (opts.model !== undefined) {
    try {
      const models = await deps.opencode.listModels({ directory });
      if (!models.some((m) => m.model === opts.model)) throw new Error(`Unknown model "${opts.model}"`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Unknown model")) throw err;
    }
  }
}

async function createSessionAtResolvedDirectory(
  resolved: string,
  opts: CreateSessionOptions,
  ctx: ToolContext,
  options: { verifyLocation?: boolean } = {},
): Promise<CreateSessionResult> {
  const { config, deps } = ctx;
  await validateAgentAndModel(resolved, opts, ctx);
  const session = await deps.opencode.createSession({
    directory: resolved,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    ...(opts.agent !== undefined ? { agent: opts.agent } : {}),
    ...(opts.model !== undefined ? { model: opts.model } : {}),
    ...(opts.lead === true ? { lead: true } : {}),
  });

  if (
    options.verifyLocation === true &&
    (session.directory.length === 0 ||
      normalizePathForCompare(session.directory) !== normalizePathForCompare(resolved))
  ) {
    throw new Error(
      `OpenCode created session ${session.id} in ${session.directory || "(unknown)"} instead of the worktree ${resolved}`,
    );
  }

  const openchamber = await registerSessionDirectory(config, {
    sessionId: session.id,
    directory: resolved,
  });

  let prompted = false;
  if (opts.prompt !== undefined) {
    try {
      await deps.opencode.sendPrompt(session.id, { text: opts.prompt });
      prompted = true;
    } catch (err) {
      if (options.verifyLocation === true) {
        throw new PromptFailureError(
          session.id,
          `sending the first prompt failed: ${errorMessage(err)}`,
        );
      }
      throw err;
    }
  }

  return {
    sessionId: session.id,
    directory: resolved,
    ...(session.title !== undefined ? { title: session.title } : {}),
    ...(session.agent !== undefined ? { agent: session.agent } : {}),
    ...(session.model !== undefined ? { model: session.model } : {}),
    ...(session.variant !== undefined ? { variant: session.variant } : {}),
    ...(opts.lead === true ? { lead: true as const } : {}),
    prompted,
    openchamber,
  };
}

export async function createSessionInFolder(
  directory: string,
  opts: CreateSessionOptions,
  ctx: ToolContext,
): Promise<CreateSessionResult> {
  const resolved = await resolveExistingDirectory(directory, ctx);
  return createSessionAtResolvedDirectory(resolved, opts, ctx);
}

interface WorktreePreflight {
  mainCheckout: string;
  head: string;
}

async function preflightWorktree(
  directory: string,
  worktree: CreateWorktreeOptions,
  ctx: ToolContext,
): Promise<WorktreePreflight> {
  const { config } = ctx;
  const resolved = await resolveExistingDirectory(directory, ctx);
  safeName(worktree.name);

  let top: string;
  try {
    top = (await git(["-C", resolved, "rev-parse", "--show-toplevel"], { config })).stdout.trim();
  } catch {
    throw new Error(`Refused: "${directory}" is not a git repository inside PROJECTS_DIR`);
  }
  let mainCheckout: string;
  try {
    mainCheckout = await resolveInside(config.projectsDir, top);
  } catch {
    throw new Error(`Refused: "${directory}" is not a git repository inside PROJECTS_DIR`);
  }

  let head: string;
  try {
    head = (
      await git(["-C", mainCheckout, "rev-parse", "--verify", "HEAD^{commit}"], { config })
    ).stdout.trim();
  } catch {
    throw new Error("Refused: repository has no commits; nothing was created");
  }

  if (worktree.branch !== undefined) {
    const branch = worktree.branch;
    let valid = branch.length > 0 && !branch.startsWith("-") && branch === branch.trim();
    if (valid) {
      try {
        await git(["-C", mainCheckout, "check-ref-format", "--branch", branch], { config });
      } catch {
        valid = false;
      }
    }
    if (!valid) {
      throw new Error(`Refused: "${branch}" is not a valid branch name`);
    }
  }

  if (!config.openchamberUrl || !config.openchamberToken) {
    throw new Error(
      "Refused: worktree creation requires OPENCHAMBER_URL and OPENCHAMBER_TOKEN; nothing was created",
    );
  }

  return { mainCheckout, head };
}

function mapOpenChamberWorktreeError(err: unknown, action: string): Error {
  if (err instanceof OpenChamberError) {
    if (err.code === "branch_exists" && err.detail) return new Error(err.detail);
    return new Error(`OpenChamber ${action} failed: ${err.message}`);
  }
  return new Error(`${action} failed: ${errorMessage(err)}`);
}

function validationError(validation: WorktreeValidation, requestedBranch?: string): string {
  const first = validation.errors[0];
  if (!first) return "Worktree validation failed";
  if (first.code === "branch_exists") {
    if (first.message.startsWith("Branch already exists")) return first.message;
    return `Branch already exists: ${requestedBranch ?? first.message}`;
  }
  return first.message.length > 0 ? first.message : `Worktree validation failed: ${first.code}`;
}

export async function createSessionWithWorktree(
  directory: string,
  opts: CreateWorktreeSessionOptions,
  ctx: ToolContext,
): Promise<CreateSessionResult> {
  const { config } = ctx;
  const preflight = await preflightWorktree(directory, opts.worktree, ctx);
  const input: WorktreeCreateRequest = {
    mode: "new",
    worktreeName: opts.worktree.name,
    ...(opts.worktree.branch !== undefined ? { branchName: opts.worktree.branch } : {}),
  };

  let validation: WorktreeValidation;
  try {
    validation = await validateWorktreeCreate(config, preflight.mainCheckout, input);
  } catch (err) {
    throw mapOpenChamberWorktreeError(err, "validate worktree");
  }
  if (!validation.ok) {
    throw new Error(validationError(validation, opts.worktree.branch ?? validation.resolved?.localBranch ?? undefined));
  }

  let existingRows;
  try {
    existingRows = await listWorktrees(config, preflight.mainCheckout);
  } catch (err) {
    throw mapOpenChamberWorktreeError(err, "list worktrees");
  }
  const mainCheckoutNormalized = normalizePathForCompare(preflight.mainCheckout);
  if (
    existingRows.some(
      (row) =>
        path.basename(row.path) === opts.worktree.name &&
        normalizePathForCompare(row.path) !== mainCheckoutNormalized,
    )
  ) {
    throw new Error(`Worktree name already exists: ${opts.worktree.name}`);
  }

  let preview;
  try {
    preview = await previewWorktreeCreate(config, preflight.mainCheckout, input);
  } catch (err) {
    throw mapOpenChamberWorktreeError(err, "preview worktree");
  }
  if (preview.name !== opts.worktree.name) {
    throw new Error(`Worktree name already exists: ${opts.worktree.name}`);
  }

  let created;
  const createWithTitle = { ...input, ...(opts.title !== undefined ? { taskTitle: opts.title } : {}) };
  try {
    created = await createWorktree(config, preflight.mainCheckout, createWithTitle);
  } catch (err) {
    const rejectedTaskTitle =
      opts.title !== undefined &&
      err instanceof OpenChamberError &&
      err.status === 400 &&
      /taskTitle/i.test(`${err.detail ?? ""} ${err.message}`);
    if (rejectedTaskTitle) {
      try {
        created = await createWorktree(config, preflight.mainCheckout, input);
      } catch (retryErr) {
        throw mapOpenChamberWorktreeError(retryErr, "create worktree");
      }
    } else {
      throw mapOpenChamberWorktreeError(err, "create worktree");
    }
  }

  let rows;
  try {
    rows = await listWorktrees(config, preflight.mainCheckout);
  } catch (err) {
    throw new Error(
      `Created worktree ${created.path} on branch ${created.branch} at ${created.head}, but verifying the worktree list failed: ${errorMessage(err)}. The worktree was left in place; nothing was deleted.`,
    );
  }

  let worktreePath: string;
  try {
    worktreePath = await resolveReportedWorktree(
      config.projectsDir,
      preflight.mainCheckout,
      created.path,
      rows.map((row) => row.path),
    );
  } catch (err) {
    throw new Error(
      `Created worktree ${created.path} on branch ${created.branch} at ${created.head}, but the server did not report it for ${preflight.mainCheckout}: ${errorMessage(err)}. The worktree was left in place; nothing was deleted.`,
    );
  }

  let sessionResult: CreateSessionResult;
  try {
    sessionResult = await createSessionAtResolvedDirectory(worktreePath, opts, ctx, { verifyLocation: true });
  } catch (err) {
    const failedSessionId = err instanceof PromptFailureError ? err.sessionId : undefined;
    throw new Error(
      `Created worktree ${worktreePath} on branch ${created.branch} at ${created.head}, but creating or starting the session failed: ${errorMessage(err)}. The worktree${failedSessionId !== undefined ? ` and session ${failedSessionId}` : " and any session"} were left in place; nothing was deleted.`,
    );
  }

  return {
    ...sessionResult,
    worktree: {
      path: worktreePath,
      branch: created.branch,
      baseCommit: created.head,
    },
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface ProjectStartInput {
  repo: string;
  prompt: string;
  dest?: string;
  name?: string;
  branch?: string;
  depth?: number;
  agent?: string;
  model?: string;
  title?: string;
}

export interface ProjectStartResult {
  path: string;
  remote: string;
  branch: string;
  commit: string;
  sessionId: string;
}

export async function projectStart(
  input: ProjectStartInput,
  ctx: ToolContext,
): Promise<ProjectStartResult> {
  const { config } = ctx;
  const spec = parseRepo(input.repo, config);
  assertOwnerAllowed(spec.owner, config);
  const destDir = await resolveInside(config.projectsDir, input.dest);
  const target = path.join(destDir, safeName(input.name ?? spec.name));
  const cloned = await cloneRepo(
    spec,
    target,
    { branch: input.branch, depth: input.depth },
    config,
  );

  let session: CreateSessionResult;
  try {
    session = await createSessionInFolder(
      cloned.path,
      {
        prompt: input.prompt,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.agent !== undefined ? { agent: input.agent } : {}),
        ...(input.model !== undefined ? { model: input.model } : {}),
      },
      ctx,
    );
  } catch (err) {
    throw new Error(`Cloned to ${cloned.path} but starting the session failed: ${errorMessage(err)}`);
  }

  return {
    path: cloned.path,
    remote: cloned.remote,
    branch: cloned.branch,
    commit: cloned.commit,
    sessionId: session.sessionId,
  };
}

export interface OrgAuditInput {
  owner: string;
  dest: string;
  prompt: string;
  agent?: string;
  model?: string;
  title?: string;
  includeForks?: boolean;
  includeArchived?: boolean;
  match?: string;
  limit?: number;
  depth?: number;
}

export interface OrgAuditResult {
  clone: OrgCloneSummary;
  sessionId: string;
  directory: string;
}

type OrgCloneSummary = Awaited<ReturnType<typeof orgClone>>;

export async function orgAudit(
  input: OrgAuditInput,
  ctx: ToolContext,
  update: (p: Partial<Job["progress"]>) => void,
): Promise<OrgAuditResult> {
  const { config } = ctx;
  assertOwnerAllowed(input.owner, config);
  safeName(input.owner);
  const destDir = await resolveInside(config.projectsDir, input.dest);

  const clone = await orgClone(
    {
      owner: input.owner,
      dest: input.dest,
      includeForks: input.includeForks ?? false,
      includeArchived: input.includeArchived ?? false,
      ...(input.match !== undefined ? { match: input.match } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.depth !== undefined ? { depth: input.depth } : {}),
    },
    config,
    update,
  );

  let session: CreateSessionResult;
  try {
    session = await createSessionInFolder(
      destDir,
      {
        title: input.title ?? `Audit ${input.owner}`,
        prompt: input.prompt,
        ...(input.agent !== undefined ? { agent: input.agent } : {}),
        ...(input.model !== undefined ? { model: input.model } : {}),
      },
      ctx,
    );
  } catch (err) {
    throw new Error(`Cloned into ${destDir} but starting the session failed: ${errorMessage(err)}`);
  }

  return {
    clone,
    sessionId: session.sessionId,
    directory: session.directory,
  };
}
