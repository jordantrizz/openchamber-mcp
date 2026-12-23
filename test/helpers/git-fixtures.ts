import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const GIT_IDENTITY_ARGS = [
  "-c", "user.name=test",
  "-c", "user.email=test@example.com",
  "-c", "commit.gpgsign=false",
];

async function gitRun(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

async function gitOutput(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return String(result.stdout).trim();
}

export async function makeRemotes(): Promise<{ root: string; baseUrl: string }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-remotes-"));
  return { root, baseUrl: "file://" + root };
}

export async function makeBareRepo(
  root: string,
  owner: string,
  name: string,
  opts: { branches?: string[] } = {},
): Promise<string> {
  const bare = path.join(root, owner, `${name}.git`);
  await fs.mkdir(path.dirname(bare), { recursive: true });
  await gitRun(root, ["init", "--bare", bare]);

  const seedsDir = path.join(root, ".seeds");
  await fs.mkdir(seedsDir, { recursive: true });
  const seed = await fs.mkdtemp(path.join(seedsDir, `${name}-`));
  await gitRun(seed, ["init", "-b", "main"]);
  await fs.writeFile(path.join(seed, "README.md"), `# ${name}\n`);
  await gitRun(seed, ["add", "README.md"]);
  await gitRun(seed, [...GIT_IDENTITY_ARGS, "commit", "-m", "Initial commit"]);
  await gitRun(seed, ["remote", "add", "origin", bare]);
  await gitRun(seed, ["push", "origin", "main"]);

  for (const branch of opts.branches ?? []) {
    await gitRun(seed, ["checkout", "-b", branch]);
    await fs.writeFile(path.join(seed, `${branch}.txt`), `${branch}\n`);
    await gitRun(seed, ["add", `${branch}.txt`]);
    await gitRun(seed, [...GIT_IDENTITY_ARGS, "commit", "-m", `Add ${branch} branch`]);
    await gitRun(seed, ["push", "origin", branch]);
  }

  return bare;
}

export interface WorkingRepo {
  path: string;
  head: string;
  branch: string;
}

export interface WorkingRepoOptions {
  branches?: string[];
  dirty?: {
    staged?: string;
    unstaged?: string;
    untracked?: string;
  };
}

export async function makeWorkingRepo(
  root: string,
  name: string,
  opts: WorkingRepoOptions = {},
): Promise<WorkingRepo> {
  const repo = path.join(root, name);
  await fs.mkdir(repo, { recursive: true });
  await gitRun(repo, ["init", "-b", "main"]);
  await fs.writeFile(path.join(repo, "README.md"), `# ${name}\n`);
  await gitRun(repo, ["add", "README.md"]);
  await gitRun(repo, [...GIT_IDENTITY_ARGS, "commit", "-m", "Initial commit"]);

  for (const branch of opts.branches ?? []) {
    await gitRun(repo, ["checkout", "-b", branch]);
    await fs.writeFile(path.join(repo, `${branch}.txt`), `${branch}\n`);
    await gitRun(repo, ["add", `${branch}.txt`]);
    await gitRun(repo, [...GIT_IDENTITY_ARGS, "commit", "-m", `Add ${branch} branch`]);
    await gitRun(repo, ["checkout", "main"]);
  }

  const head = await gitOutput(repo, ["rev-parse", "HEAD"]);
  if (opts.dirty?.staged !== undefined) {
    await fs.writeFile(path.join(repo, "staged.txt"), opts.dirty.staged);
    await gitRun(repo, ["add", "staged.txt"]);
  }
  if (opts.dirty?.unstaged !== undefined) {
    await fs.writeFile(path.join(repo, "README.md"), opts.dirty.unstaged);
  }
  if (opts.dirty?.untracked !== undefined) {
    await fs.writeFile(path.join(repo, "untracked.txt"), opts.dirty.untracked);
  }

  return { path: repo, head, branch: "main" };
}

export async function makeLinkedWorktree(
  repoPath: string,
  parentDir: string,
  name: string,
  branch = `openchamber/${name}`,
): Promise<WorkingRepo> {
  await fs.mkdir(parentDir, { recursive: true });
  const target = path.join(parentDir, name);
  await gitRun(repoPath, ["worktree", "add", "-b", branch, target]);
  const head = await gitOutput(target, ["rev-parse", "HEAD"]);
  return { path: target, head, branch };
}
