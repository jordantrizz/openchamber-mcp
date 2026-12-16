import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Config } from "./config.js";
import { stripCredentials } from "./git.js";

const execFileAsync = promisify(execFile);

export interface OwnerRepo {
  name: string;
  isFork: boolean;
  isArchived: boolean;
}

function redact(text: string, config: Config): string {
  let out = stripCredentials(text);
  if (config.ghToken) out = out.split(config.ghToken).join("***");
  return out;
}

function firstLine(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.length > 0);
  return line ?? "";
}

async function listWithGh(
  owner: string,
  limit: number,
  config: Config,
): Promise<OwnerRepo[]> {
  const args = [
    "repo",
    "list",
    owner,
    "--json",
    "name,isFork,isArchived",
    "--limit",
    String(limit),
  ];
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (config.ghToken) env.GH_TOKEN = config.ghToken;
  try {
    const { stdout } = await execFileAsync(config.ghBin, args, {
      env,
      maxBuffer: 16 * 1024 * 1024,
    });
    const parsed = JSON.parse(String(stdout)) as Array<{
      name?: unknown;
      isFork?: unknown;
      isArchived?: unknown;
    }>;
    if (!Array.isArray(parsed)) throw new Error("gh repo list returned a non-array");
    return parsed.map((item) => {
      if (typeof item.name !== "string") {
        throw new Error("gh repo list returned a repo without a name");
      }
      return {
        name: item.name,
        isFork: Boolean(item.isFork),
        isArchived: Boolean(item.isArchived),
      };
    });
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string | Buffer };
    if (e.code === "ENOENT") {
      return await listWithRest(owner, limit, config);
    }
    const stderr = e.stderr !== undefined ? String(e.stderr) : "";
    const detail = firstLine(stderr) || firstLine(e.message ?? "unknown error");
    throw new Error(`gh repo list failed: ${redact(detail, config)}`);
  }
}

async function listWithRest(
  owner: string,
  limit: number,
  config: Config,
): Promise<OwnerRepo[]> {
  if (limit <= 0) return [];
  const base = config.githubApiUrl.replace(/\/+$/, "");
  const results: OwnerRepo[] = [];
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
  };
  if (config.ghToken) headers.authorization = `Bearer ${config.ghToken}`;

  let page = 1;
  while (results.length < limit) {
    const url = `${base}/users/${encodeURIComponent(owner)}/repos?per_page=100&page=${page}&type=owner`;
    let response: Response;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`GitHub REST request failed: ${redact(message, config)}`);
    }
    if (!response.ok) {
      await response.arrayBuffer().catch(() => undefined);
      throw new Error(`GitHub REST request failed: HTTP ${response.status}`);
    }
    let batch: unknown;
    try {
      batch = await response.json();
    } catch {
      throw new Error("GitHub REST response was not valid JSON");
    }
    if (!Array.isArray(batch)) {
      throw new Error("GitHub REST response was not an array");
    }
    for (const item of batch as Array<Record<string, unknown>>) {
      if (typeof item.name !== "string") {
        throw new Error("GitHub REST response had a repo without a name");
      }
      results.push({
        name: item.name,
        isFork: Boolean(item.fork),
        isArchived: Boolean(item.archived),
      });
    }
    if (batch.length < 100) break;
    page += 1;
  }
  return results.slice(0, limit);
}

export async function listOwnerRepos(
  owner: string,
  opts: { limit: number },
  config: Config,
): Promise<OwnerRepo[]> {
  return await listWithGh(owner, opts.limit, config);
}
