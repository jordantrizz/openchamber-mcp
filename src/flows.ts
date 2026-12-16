import fs from "node:fs/promises";
import path from "node:path";
import { cloneRepo } from "./clone.js";
import type { Job } from "./jobs.js";
import { registerSessionDirectory } from "./openchamber.js";
import { orgClone } from "./org-clone.js";
import { resolveInside, safeName } from "./paths.js";
import { assertOwnerAllowed, parseRepo } from "./repo-spec.js";
import type { ToolContext } from "./server.js";

export interface CreateSessionOptions {
  title?: string;
  agent?: string;
  model?: string;
  prompt?: string;
}

export interface CreateSessionResult {
  sessionId: string;
  directory: string;
  title?: string;
  prompted: boolean;
  openchamber: Awaited<ReturnType<typeof registerSessionDirectory>>;
}

export async function createSessionInFolder(
  directory: string,
  opts: CreateSessionOptions,
  ctx: ToolContext,
): Promise<CreateSessionResult> {
  const { config, deps } = ctx;
  const resolved = await resolveInside(config.projectsDir, directory);
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Error(`Refused: ${directory} does not exist`);
  }

  const session = await deps.opencode.createSession({
    directory: resolved,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    ...(opts.agent !== undefined ? { agent: opts.agent } : {}),
    ...(opts.model !== undefined ? { model: opts.model } : {}),
  });

  const openchamber = await registerSessionDirectory(config, {
    sessionId: session.id,
    directory: resolved,
  });

  let prompted = false;
  if (opts.prompt !== undefined) {
    await deps.opencode.sendPrompt(session.id, { text: opts.prompt });
    prompted = true;
  }

  return {
    sessionId: session.id,
    directory: resolved,
    ...(session.title !== undefined ? { title: session.title } : {}),
    prompted,
    openchamber,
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
