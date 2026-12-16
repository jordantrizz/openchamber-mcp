export function globToRegExp(glob) {
    let pattern = "";
    for (const ch of glob) {
        if (ch === "*") {
            pattern += ".*";
        }
        else if (ch === "?") {
            pattern += ".";
        }
        else {
            pattern += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        }
    }
    return new RegExp(`^${pattern}$`, "i");
}
