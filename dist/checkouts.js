import fs from "node:fs/promises";
import path from "node:path";
export async function hasGitDir(full) {
    try {
        await fs.lstat(path.join(full, ".git"));
        return true;
    }
    catch {
        return false;
    }
}
export async function childDirectories(dir) {
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    }
    catch {
        return [];
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const result = [];
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        let stat;
        try {
            stat = await fs.lstat(full);
        }
        catch {
            continue;
        }
        if (stat.isSymbolicLink() || !stat.isDirectory())
            continue;
        result.push(full);
    }
    return result;
}
