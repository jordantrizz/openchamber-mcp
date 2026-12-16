import fs from "node:fs/promises";
import path from "node:path";
import type { Config } from "./config.js";
import { git, stripCredentials } from "./git.js";
import { assertAbsent } from "./paths.js";
import type { RepoSpec } from "./repo-spec.js";

export async function cloneRepo(
  spec: RepoSpec,
  targetDir: string,
  opts: { branch?: string; depth?: number },
  config: Config,
): Promise<{ path: string; remote: string; branch: string; commit: string }> {
  await assertAbsent(targetDir);
  await fs.mkdir(path.dirname(targetDir), { recursive: true });

  const args = ["clone"];
  if (opts.branch) args.push("--branch", opts.branch);
  if (opts.depth !== undefined) args.push("--depth", String(opts.depth));
  args.push("--", spec.cloneUrl, targetDir);

  await git(args, { config });

  const branchResult = await git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: targetDir, config });
  const commitResult = await git(["rev-parse", "HEAD"], { cwd: targetDir, config });
  return {
    path: targetDir,
    remote: stripCredentials(spec.displayUrl),
    branch: branchResult.stdout.trim(),
    commit: commitResult.stdout.trim(),
  };
}
