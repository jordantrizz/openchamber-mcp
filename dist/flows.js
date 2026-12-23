import fs from "node:fs/promises";
import path from "node:path";
import { cloneRepo } from "./clone.js";
import { registerSessionDirectory } from "./openchamber.js";
import { orgClone } from "./org-clone.js";
import { resolveInside, safeName } from "./paths.js";
import { assertOwnerAllowed, parseRepo } from "./repo-spec.js";
export async function createSessionInFolder(directory, opts, ctx) {
    const { config, deps } = ctx;
    const resolved = await resolveInside(config.projectsDir, directory);
    try {
        const stat = await fs.stat(resolved);
        if (!stat.isDirectory())
            throw new Error("not a directory");
    }
    catch {
        throw new Error(`Refused: ${directory} does not exist`);
    }
    if (opts.agent !== undefined) {
        try {
            const agents = await deps.opencode.listAgents({ directory: resolved });
            if (!agents.some((a) => a.id === opts.agent))
                throw new Error(`Unknown agent "${opts.agent}"`);
        }
        catch (err) {
            if (err instanceof Error && err.message.startsWith("Unknown agent"))
                throw err;
        }
    }
    if (opts.model !== undefined) {
        try {
            const models = await deps.opencode.listModels({ directory: resolved });
            if (!models.some((m) => m.model === opts.model))
                throw new Error(`Unknown model "${opts.model}"`);
        }
        catch (err) {
            if (err instanceof Error && err.message.startsWith("Unknown model"))
                throw err;
        }
    }
    const session = await deps.opencode.createSession({
        directory: resolved,
        ...(opts.title !== undefined ? { title: opts.title } : {}),
        ...(opts.agent !== undefined ? { agent: opts.agent } : {}),
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.lead === true ? { lead: true } : {}),
    });
    const openchamber = await registerSessionDirectory(config, {
        sessionId: session.id,
        directory: resolved,
    });
    let prompted = false;
    if (opts.prompt !== undefined) {
        await deps.opencode.sendPrompt(session.id, { text: opts.prompt });
        prompted = true;
    }
    return {
        sessionId: session.id,
        directory: resolved,
        ...(session.title !== undefined ? { title: session.title } : {}),
        ...(session.agent !== undefined ? { agent: session.agent } : {}),
        ...(session.model !== undefined ? { model: session.model } : {}),
        ...(session.variant !== undefined ? { variant: session.variant } : {}),
        ...(opts.lead === true ? { lead: true } : {}),
        prompted,
        openchamber,
    };
}
function errorMessage(err) {
    return err instanceof Error ? err.message : String(err);
}
export async function projectStart(input, ctx) {
    const { config } = ctx;
    const spec = parseRepo(input.repo, config);
    assertOwnerAllowed(spec.owner, config);
    const destDir = await resolveInside(config.projectsDir, input.dest);
    const target = path.join(destDir, safeName(input.name ?? spec.name));
    const cloned = await cloneRepo(spec, target, { branch: input.branch, depth: input.depth }, config);
    let session;
    try {
        session = await createSessionInFolder(cloned.path, {
            prompt: input.prompt,
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.agent !== undefined ? { agent: input.agent } : {}),
            ...(input.model !== undefined ? { model: input.model } : {}),
        }, ctx);
    }
    catch (err) {
        throw new Error(`Cloned to ${cloned.path} but starting the session failed: ${errorMessage(err)}`);
    }
    return {
        path: cloned.path,
        remote: cloned.remote,
        branch: cloned.branch,
        commit: cloned.commit,
        sessionId: session.sessionId,
    };
}
export async function orgAudit(input, ctx, update) {
    const { config } = ctx;
    assertOwnerAllowed(input.owner, config);
    safeName(input.owner);
    const destDir = await resolveInside(config.projectsDir, input.dest);
    const clone = await orgClone({
        owner: input.owner,
        dest: input.dest,
        includeForks: input.includeForks ?? false,
        includeArchived: input.includeArchived ?? false,
        ...(input.match !== undefined ? { match: input.match } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.depth !== undefined ? { depth: input.depth } : {}),
    }, config, update);
    let session;
    try {
        session = await createSessionInFolder(destDir, {
            title: input.title ?? `Audit ${input.owner}`,
            prompt: input.prompt,
            ...(input.agent !== undefined ? { agent: input.agent } : {}),
            ...(input.model !== undefined ? { model: input.model } : {}),
        }, ctx);
    }
    catch (err) {
        throw new Error(`Cloned into ${destDir} but starting the session failed: ${errorMessage(err)}`);
    }
    return {
        clone,
        sessionId: session.sessionId,
        directory: session.directory,
    };
}
