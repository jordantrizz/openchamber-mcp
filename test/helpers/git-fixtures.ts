import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

async function gitRun(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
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
  await gitRun(seed, [
    "-c", "user.name=test",
    "-c", "user.email=test@example.com",
    "-c", "commit.gpgsign=false",
    "commit", "-m", "Initial commit",
  ]);
  await gitRun(seed, ["remote", "add", "origin", bare]);
  await gitRun(seed, ["push", "origin", "main"]);

  for (const branch of opts.branches ?? []) {
    await gitRun(seed, ["checkout", "-b", branch]);
    await fs.writeFile(path.join(seed, `${branch}.txt`), `${branch}\n`);
    await gitRun(seed, ["add", `${branch}.txt`]);
    await gitRun(seed, [
      "-c", "user.name=test",
      "-c", "user.email=test@example.com",
      "-c", "commit.gpgsign=false",
      "commit", "-m", `Add ${branch} branch`,
    ]);
    await gitRun(seed, ["push", "origin", branch]);
  }

  return bare;
}
