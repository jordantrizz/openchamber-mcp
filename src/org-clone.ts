import fs from "node:fs/promises";
import path from "node:path";
import { cloneRepo } from "./clone.js";
import type { Config } from "./config.js";
import { stripCredentials } from "./git.js";
import { listOwnerRepos } from "./github.js";
import { globToRegExp } from "./glob.js";
import type { Job } from "./jobs.js";
import { PathError, resolveInside, safeName } from "./paths.js";
import { assertOwnerAllowed, parseRepo, type RepoSpec } from "./repo-spec.js";

export interface OrgCloneInput {
  owner: string;
  dest: string;
  includeForks?: boolean;
  includeArchived?: boolean;
  match?: string;
  limit?: number;
  depth?: number;
}

export interface OrgCloneResult {
  dest: string;
  cloned: { repo: string; path: string; commit: string }[];
  skipped: { repo: string; reason: string }[];
  failed: { repo: string; error: string }[];
}

export type CloneFn = (
  spec: RepoSpec,
  targetDir: string,
  opts: { branch?: string; depth?: number },
  config: Config,
) => Promise<{ path: string; remote: string; branch: string; commit: string }>;

interface CloneTask {
  name: string;
  spec?: RepoSpec;
  target?: string;
  skip?: boolean;
  preError?: string;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

export async function orgClone(
  input: OrgCloneInput,
  config: Config,
  update: (p: Partial<Job["progress"]>) => void,
  deps: { clone?: CloneFn } = {},
): Promise<OrgCloneResult> {
  assertOwnerAllowed(input.owner, config);
  safeName(input.owner);
  const destDir = await resolveInside(config.projectsDir, input.dest);

  if (await pathExists(destDir)) {
    const stat = await fs.stat(destDir);
    if (!stat.isDirectory()) {
      throw new PathError(`Refused: ${destDir} exists and is not a folder`);
    }
  } else {
    await fs.mkdir(destDir, { recursive: true });
  }

  const limit = input.limit ?? 1000;
  const listed = await listOwnerRepos(input.owner, { limit }, config);
  let matcher: RegExp | undefined;
  if (input.match !== undefined) matcher = globToRegExp(input.match);

  const filtered = listed.filter((repo) => {
    if (!input.includeForks && repo.isFork) return false;
    if (!input.includeArchived && repo.isArchived) return false;
    if (matcher && !matcher.test(repo.name)) return false;
    return true;
  });

  const tasks: CloneTask[] = [];
  for (const repo of filtered) {
    const task: CloneTask = { name: repo.name };
    try {
      const spec = parseRepo(`${input.owner}/${repo.name}`, config);
      const target = path.join(destDir, safeName(repo.name));
      task.spec = spec;
      task.target = target;
      if (await pathExists(target)) task.skip = true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      task.preError = stripCredentials(message);
    }
    tasks.push(task);
  }

  const clone = deps.clone ?? cloneRepo;
  const cloned: OrgCloneResult["cloned"] = [];
  const skipped: OrgCloneResult["skipped"] = [];
  const failed: OrgCloneResult["failed"] = [];
  const total = tasks.length;
  let done = 0;
  let nextIndex = 0;

  const runTask = async (task: CloneTask): Promise<void> => {
    if (task.preError !== undefined) {
      failed.push({ repo: task.name, error: task.preError });
    } else if (task.skip) {
      skipped.push({ repo: task.name, reason: "exists" });
    } else {
      try {
        const result = await clone(task.spec!, task.target!, { depth: input.depth }, config);
        cloned.push({ repo: task.name, path: result.path, commit: result.commit });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failed.push({ repo: task.name, error: stripCredentials(message) });
      }
    }
    done += 1;
    update({ total, done, message: task.name });
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= tasks.length) return;
      await runTask(tasks[index]);
    }
  };

  const workerCount = Math.min(3, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  cloned.sort((a, b) => a.repo.localeCompare(b.repo));
  skipped.sort((a, b) => a.repo.localeCompare(b.repo));
  failed.sort((a, b) => a.repo.localeCompare(b.repo));

  return { dest: destDir, cloned, skipped, failed };
}
