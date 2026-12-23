import { trimMessages } from "./trim.js";
function visible(message, includeReasoning, includeTools) {
    return {
        ...message,
        parts: message.parts.filter((p) => {
            if (!includeReasoning && p.type === "reasoning")
                return false;
            if (!includeTools && p.type === "tool")
                return false;
            return true;
        }),
    };
}
export async function readRecentMessages(opencode, sessionId, options) {
    const includeIdle = options.includeIdle ?? false;
    const scanLimit = options.scanLimit ?? 1000;
    const wanted = options.limit + 1;
    let cursor;
    let scanned = 0;
    let idleOmitted = 0;
    let scanLimited = false;
    const newest = [];
    while (newest.length < wanted) {
        const page = await opencode.getMessagesPage(sessionId, {
            limit: Math.min(200, wanted - newest.length),
            ...(cursor !== undefined ? { cursor } : {}),
        });
        scanned += page.messages.length;
        for (let i = page.messages.length - 1; i >= 0 && newest.length < wanted; i--) {
            const message = page.messages[i];
            if (!includeIdle && message.role === "idle") {
                idleOmitted += 1;
                continue;
            }
            newest.push(message);
        }
        if (page.next === undefined)
            break;
        if (scanned >= scanLimit) {
            scanLimited = true;
            break;
        }
        cursor = page.next;
    }
    const filtered = newest.reverse().map((m) => visible(m, options.includeReasoning ?? false, options.includeTools ?? true));
    const trimmed = trimMessages(filtered, { limit: options.limit });
    return {
        ...trimmed,
        truncated: trimmed.truncated || scanLimited,
        idleOmitted,
        scanLimited,
    };
}
