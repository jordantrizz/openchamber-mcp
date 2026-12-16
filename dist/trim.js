function cutPart(part, maxPartChars) {
    let cut = false;
    const out = { ...part };
    if (typeof out.text === "string" && out.text.length > maxPartChars) {
        const dropped = out.text.length - maxPartChars;
        out.text = `${out.text.slice(0, maxPartChars)}… [cut ${dropped} chars]`;
        cut = true;
    }
    if (typeof out.output === "string" && out.output.length > maxPartChars) {
        const dropped = out.output.length - maxPartChars;
        out.output = `${out.output.slice(0, maxPartChars)}… [cut ${dropped} chars]`;
        cut = true;
    }
    return { part: out, cut };
}
function jsonSize(messages) {
    return JSON.stringify(messages).length;
}
export function trimMessages(msgs, options = {}) {
    const limit = options.limit ?? 10;
    const maxPartChars = options.maxPartChars ?? 2000;
    const maxTotalChars = options.maxTotalChars ?? 20000;
    const keptCount = Math.max(0, limit);
    const skipped = Math.max(0, msgs.length - keptCount);
    let omitted = skipped;
    let truncated = skipped > 0;
    let messages = msgs.slice(skipped).map((message) => ({
        ...message,
        parts: message.parts.map((part) => {
            const result = cutPart(part, maxPartChars);
            if (result.cut)
                truncated = true;
            return result.part;
        }),
    }));
    while (messages.length > 0 && jsonSize(messages) > maxTotalChars) {
        messages.shift();
        omitted += 1;
        truncated = true;
    }
    return { messages, truncated, omitted };
}
