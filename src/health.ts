import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import type { Config } from "./config.js";
import type { OpenCodeClient } from "./opencode/types.js";

const execFileAsync = promisify(execFile);

export const HEALTH_COMMAND_TIMEOUT_MS = 5000;

export interface ProjectsDirHealth {
  path: string;
  exists: boolean;
  writable: boolean;
  isDirectory?: boolean;
  ownerUid?: number;
  ownerGid?: number;
  runningUid?: number;
  runningGid?: number;
  error?: string;
}

export interface CommandHealth {
  ok: boolean;
  version?: string;
}

export interface GhHealth extends CommandHealth {
  authenticated?: boolean;
  login?: string;
  error?: string;
}

export interface OpenCodeServerHealth {
  url: string;
  ok: boolean;
  status?: number;
  version?: string;
  error?: string;
  reason?: "connection-refused" | "timeout" | "network";
}

export function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    const pathname = url.pathname === "/" ? "" : url.pathname;
    return `${url.protocol}//${url.host}${pathname}`;
  } catch {
    return value.replace(/(\/\/)[^/\s@]+@/, "$1***@");
  }
}

export function scrubSecrets(text: string, config: Config): string {
  const secrets = [
    config.ghToken,
    config.opencodePassword,
    config.opencodeToken,
    config.openchamberToken,
    config.httpToken,
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  let out = text;
  for (const secret of secrets) {
    out = out.split(secret).join("***");
  }
  return out.replace(/(https?:\/\/)[^\s/@]+@/gi, "$1***@");
}

interface CommandRun {
  ok: boolean;
  stdout: string;
  stderr: string;
  missing: boolean;
  timedOut: boolean;
}

async function runCommand(
  bin: string,
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<CommandRun> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      env: opts.env ?? { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      timeout: opts.timeoutMs ?? HEALTH_COMMAND_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { ok: true, stdout: String(stdout), stderr: String(stderr), missing: false, timedOut: false };
  } catch (err) {
    const failure = err as NodeJS.ErrnoException & {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      killed?: boolean;
    };
    return {
      ok: false,
      stdout: String(failure.stdout ?? ""),
      stderr: String(failure.stderr ?? ""),
      missing: failure.code === "ENOENT",
      timedOut: failure.killed === true || failure.code === "ETIMEDOUT",
    };
  }
}

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ""
  );
}

function ghEnv(config: Config): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (config.ghToken) env.GH_TOKEN = config.ghToken;
  else delete env.GH_TOKEN;
  return env;
}

export async function checkProjectsDir(
  config: Config,
): Promise<ProjectsDirHealth> {
  const runningUid = typeof process.getuid === "function" ? process.getuid() : undefined;
  const runningGid = typeof process.getgid === "function" ? process.getgid() : undefined;
  const base = {
    path: config.projectsDir,
    ...(runningUid !== undefined ? { runningUid } : {}),
    ...(runningGid !== undefined ? { runningGid } : {}),
  };
  let stat;
  try {
    stat = await fs.stat(config.projectsDir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      ...base,
      exists: false,
      writable: false,
      ...(code && code !== "ENOENT" ? { error: code } : {}),
    };
  }
  const isDirectory = stat.isDirectory();
  const withOwner: ProjectsDirHealth = {
    ...base,
    exists: isDirectory,
    writable: false,
    isDirectory,
    ownerUid: stat.uid,
    ownerGid: stat.gid,
  };
  if (!isDirectory) {
    return { ...withOwner, error: "not a directory" };
  }
  try {
    await fs.access(config.projectsDir, fsConstants.W_OK);
    return { ...withOwner, writable: true };
  } catch {
    return withOwner;
  }
}

export async function checkGit(
  config: Config,
  opts: { timeoutMs?: number } = {},
): Promise<CommandHealth> {
  const result = await runCommand(config.gitBin, ["--version"], opts);
  return result.ok ? { ok: true, version: result.stdout.trim() } : { ok: false };
}

export async function checkGh(
  config: Config,
  opts: { timeoutMs?: number } = {},
): Promise<GhHealth> {
  const timeoutMs = opts.timeoutMs ?? HEALTH_COMMAND_TIMEOUT_MS;
  const version = await runCommand(config.ghBin, ["--version"], { timeoutMs });
  if (!version.ok) return { ok: false };
  const auth = await runCommand(config.ghBin, ["auth", "status"], {
    env: ghEnv(config),
    timeoutMs,
  });
  if (!auth.ok) {
    const detail = scrubSecrets(firstLine(auth.stderr || auth.stdout), config);
    return {
      ok: true,
      version: version.stdout.trim(),
      authenticated: false,
      ...(detail ? { error: detail } : {}),
    };
  }
  const combined = `${auth.stdout}\n${auth.stderr}`;
  const parsed = /Logged in to \S+ (?:account|as) ([^\s(]+)/i.exec(combined);
  let login = parsed?.[1];
  if (!login && config.ghToken) {
    const whoami = await runCommand(config.ghBin, ["api", "user", "--jq", ".login"], {
      env: ghEnv(config),
      timeoutMs,
    });
    if (whoami.ok) {
      const candidate = firstLine(whoami.stdout);
      if (/^[A-Za-z0-9-]+$/.test(candidate)) login = candidate;
    }
  }
  return {
    ok: true,
    version: version.stdout.trim(),
    authenticated: true,
    ...(login !== undefined ? { login } : {}),
  };
}

export async function checkOpenCode(
  config: Config,
  opencode: OpenCodeClient,
): Promise<OpenCodeServerHealth> {
  const health = await opencode.health();
  return {
    url: redactUrl(config.opencodeUrl),
    ok: health.ok,
    ...(health.status !== undefined ? { status: health.status } : {}),
    ...(health.version !== undefined ? { version: health.version } : {}),
    ...(health.error !== undefined ? { error: scrubSecrets(health.error, config) } : {}),
    ...(health.reason !== undefined ? { reason: health.reason } : {}),
  };
}
