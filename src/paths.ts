import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathError";
  }
}

async function canonicalNearest(input: string): Promise<string> {
  let current = path.resolve(input);
  const tail: string[] = [];
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return tail.length === 0 ? real : path.join(real, ...tail.reverse());
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
      const parent = path.dirname(current);
      if (parent === current) return current;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

function expandInput(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

export async function resolveInside(base: string, input?: string): Promise<string> {
  const baseAbs = path.resolve(base);
  let candidate: string;
  if (input === undefined || input === "") {
    candidate = baseAbs;
  } else {
    const expanded = expandInput(input);
    candidate = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(baseAbs, expanded);
  }
  candidate = path.normalize(candidate);

  const refusal = (): PathError =>
    new PathError(`Refused: "${input ?? ""}" is outside PROJECTS_DIR (${base})`);

  if (candidate !== baseAbs && !candidate.startsWith(baseAbs + path.sep)) {
    throw refusal();
  }

  const realBase = await canonicalNearest(baseAbs);
  const realCandidate = await canonicalNearest(candidate);
  if (realCandidate !== realBase && !realCandidate.startsWith(realBase + path.sep)) {
    throw refusal();
  }

  return candidate;
}

function normalizeReportedPath(input: string): string {
  const normalized = path.normalize(input);
  if (normalized.length > 1 && (normalized.endsWith("/") || normalized.endsWith("\\"))) {
    return normalized.replace(/[\\/]+$/, "");
  }
  return normalized;
}

export async function resolveReportedWorktree(
  projectsDir: string,
  mainCheckout: string,
  reportedPath: string,
  reportedWorktrees: readonly string[],
): Promise<string> {
  const resolvedMain = await resolveInside(projectsDir, mainCheckout);
  if (reportedPath.length === 0 || !path.isAbsolute(reportedPath)) {
    throw new PathError(`Refused: worktree "${reportedPath}" is not an absolute path reported by the server for ${resolvedMain}`);
  }
  const normalized = normalizeReportedPath(reportedPath);
  const allowed = reportedWorktrees
    .filter((entry) => path.isAbsolute(entry))
    .map((entry) => normalizeReportedPath(entry));
  const mainVariants = new Set([
    normalizeReportedPath(resolvedMain),
    normalizeReportedPath(path.resolve(mainCheckout)),
  ]);
  if (!allowed.includes(normalized) || mainVariants.has(normalized)) {
    throw new PathError(
      `Refused: worktree "${reportedPath}" was not reported by the server for ${resolvedMain}`,
    );
  }
  return normalized;
}

export async function assertAbsent(p: string): Promise<void> {
  try {
    await fs.lstat(p);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  throw new PathError(`Refused: ${p} already exists; nothing was changed`);
}

export function safeName(name: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name === "." || name === "..") {
    throw new PathError(`Refused: "${name}" is not a safe folder name`);
  }
  return name;
}
