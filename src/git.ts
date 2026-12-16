import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Config } from "./config.js";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  stderr: string;

  constructor(message: string, stderr: string) {
    super(message);
    this.name = "GitError";
    this.stderr = stderr;
  }
}

export function stripCredentials(url: string): string {
  return url.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/?#@\s]*@/g, "$1");
}

function redact(text: string, config: Config): string {
  let out = stripCredentials(text);
  if (config.ghToken) out = out.split(config.ghToken).join("***");
  return out;
}

const CREDENTIAL_HELPER =
  "credential.helper=!f() { echo username=x-access-token; echo password=$GH_TOKEN; }; f";

async function needsGitHubAuth(
  args: string[],
  opts: { cwd?: string; timeoutMs?: number; config: Config },
): Promise<boolean> {
  if (args.some((arg) => arg.startsWith("https://github.com/"))) return true;
  if (opts.cwd && (args[0] === "pull" || args[0] === "fetch")) {
    try {
      const { stdout } = await execFileAsync(
        opts.config.gitBin,
        ["-C", opts.cwd, "remote", "get-url", "origin"],
        {
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
          timeout: opts.timeoutMs,
          maxBuffer: 16 * 1024 * 1024,
        },
      );
      return String(stdout).trim().startsWith("https://github.com/");
    } catch {
      return false;
    }
  }
  return false;
}

export async function git(
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; config: Config },
): Promise<{ stdout: string; stderr: string }> {
  const { config } = opts;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...opts.env,
    GIT_TERMINAL_PROMPT: "0",
  };

  let fullArgs = args;
  if (config.ghToken && (await needsGitHubAuth(args, opts))) {
    env.GH_TOKEN = config.ghToken;
    fullArgs = ["-c", "credential.helper=", "-c", CREDENTIAL_HELPER, ...args];
  }

  try {
    const result = await execFileAsync(config.gitBin, fullArgs, {
      cwd: opts.cwd,
      env,
      timeout: opts.timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { stdout: String(result.stdout), stderr: String(result.stderr) };
  } catch (err) {
    const e = err as { stderr?: string | Buffer; message?: string };
    const rawStderr = e.stderr ? String(e.stderr) : "";
    const safe = redact(rawStderr || e.message || "git failed", config);
    throw new GitError(`git ${args[0] ?? ""} failed: ${safe}`, safe);
  }
}
