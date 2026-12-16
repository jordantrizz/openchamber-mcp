import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stripCredentials } from "./git.js";
const execFileAsync = promisify(execFile);
function redact(text, config) {
    let out = stripCredentials(text);
    if (config.ghToken)
        out = out.split(config.ghToken).join("***");
    return out;
}
function firstLine(text) {
    const line = text
        .split(/\r?\n/)
        .map((item) => item.trim())
        .find((item) => item.length > 0);
    return line ?? "";
}
async function listWithGh(owner, limit, config) {
    const args = [
        "repo",
        "list",
        owner,
        "--json",
        "name,isFork,isArchived",
        "--limit",
        String(limit),
    ];
    const env = { ...process.env };
    if (config.ghToken)
        env.GH_TOKEN = config.ghToken;
    try {
        const { stdout } = await execFileAsync(config.ghBin, args, {
            env,
            maxBuffer: 16 * 1024 * 1024,
        });
        const parsed = JSON.parse(String(stdout));
        if (!Array.isArray(parsed))
            throw new Error("gh repo list returned a non-array");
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
    }
    catch (err) {
        const e = err;
        if (e.code === "ENOENT") {
            return await listWithRest(owner, limit, config);
        }
        const stderr = e.stderr !== undefined ? String(e.stderr) : "";
        const detail = firstLine(stderr) || firstLine(e.message ?? "unknown error");
        throw new Error(`gh repo list failed: ${redact(detail, config)}`);
    }
}
async function listWithRest(owner, limit, config) {
    if (limit <= 0)
        return [];
    const base = config.githubApiUrl.replace(/\/+$/, "");
    const results = [];
    const headers = {
        accept: "application/vnd.github+json",
    };
    if (config.ghToken)
        headers.authorization = `Bearer ${config.ghToken}`;
    let page = 1;
    while (results.length < limit) {
        const url = `${base}/users/${encodeURIComponent(owner)}/repos?per_page=100&page=${page}&type=owner`;
        let response;
        try {
            response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw new Error(`GitHub REST request failed: ${redact(message, config)}`);
        }
        if (!response.ok) {
            await response.arrayBuffer().catch(() => undefined);
            throw new Error(`GitHub REST request failed: HTTP ${response.status}`);
        }
        let batch;
        try {
            batch = await response.json();
        }
        catch {
            throw new Error("GitHub REST response was not valid JSON");
        }
        if (!Array.isArray(batch)) {
            throw new Error("GitHub REST response was not an array");
        }
        for (const item of batch) {
            if (typeof item.name !== "string") {
                throw new Error("GitHub REST response had a repo without a name");
            }
            results.push({
                name: item.name,
                isFork: Boolean(item.fork),
                isArchived: Boolean(item.archived),
            });
        }
        if (batch.length < 100)
            break;
        page += 1;
    }
    return results.slice(0, limit);
}
export async function listOwnerRepos(owner, opts, config) {
    return await listWithGh(owner, opts.limit, config);
}
