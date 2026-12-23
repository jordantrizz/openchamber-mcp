import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
export class PathError extends Error {
    constructor(message) {
        super(message);
        this.name = "PathError";
    }
}
async function canonicalNearest(input) {
    let current = path.resolve(input);
    const tail = [];
    for (;;) {
        try {
            const real = await fs.realpath(current);
            return tail.length === 0 ? real : path.join(real, ...tail.reverse());
        }
        catch (err) {
            const code = err.code;
            if (code !== "ENOENT" && code !== "ENOTDIR")
                throw err;
            const parent = path.dirname(current);
            if (parent === current)
                return current;
            tail.push(path.basename(current));
            current = parent;
        }
    }
}
function expandInput(input) {
    if (input === "~")
        return os.homedir();
    if (input.startsWith("~/"))
        return path.join(os.homedir(), input.slice(2));
    return input;
}
export async function resolveInside(base, input) {
    const baseAbs = path.resolve(base);
    let candidate;
    if (input === undefined || input === "") {
        candidate = baseAbs;
    }
    else {
        const expanded = expandInput(input);
        candidate = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(baseAbs, expanded);
    }
    candidate = path.normalize(candidate);
    const refusal = () => new PathError(`Refused: "${input ?? ""}" is outside PROJECTS_DIR (${base})`);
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
function normalizeReportedPath(input) {
    const normalized = path.normalize(input);
    if (normalized.length > 1 && (normalized.endsWith("/") || normalized.endsWith("\\"))) {
        return normalized.replace(/[\\/]+$/, "");
    }
    return normalized;
}
export async function resolveReportedWorktree(projectsDir, mainCheckout, reportedPath, reportedWorktrees) {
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
        throw new PathError(`Refused: worktree "${reportedPath}" was not reported by the server for ${resolvedMain}`);
    }
    return normalized;
}
export async function assertAbsent(p) {
    try {
        await fs.lstat(p);
    }
    catch (err) {
        if (err.code === "ENOENT")
            return;
        throw err;
    }
    throw new PathError(`Refused: ${p} already exists; nothing was changed`);
}
export function safeName(name) {
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name === "." || name === "..") {
        throw new PathError(`Refused: "${name}" is not a safe folder name`);
    }
    return name;
}
