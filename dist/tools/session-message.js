import { z } from "zod";
import { errorResult, okJson } from "./util.js";
function chars(value) {
    return Array.from(value);
}
function contentOf(part) {
    return part.type === "tool" ? (part.output ?? "") : (part.text ?? "");
}
export function register(server, ctx) {
    const { deps } = ctx;
    server.registerTool("session_message", {
        title: "Read one OpenCode message",
        description: "Read one message by id, one part at a time, with offset paging. " +
            "Limits: part defaults to the last non-empty text part, else part 0; offset counts Unicode characters; limit is 1..20000 (default 4000). No whole-message cap. " +
            'Example: {"sessionId": "ses_abc123", "messageId": "msg_abc123", "limit": 4000}',
        inputSchema: {
            sessionId: z.string().describe("OpenCode session id"),
            messageId: z.string().describe("OpenCode message id"),
            part: z.number().int().min(0).optional().describe("zero-based part index"),
            offset: z.number().int().min(0).optional().describe("character offset (default 0)"),
            limit: z.number().int().min(1).max(20000).optional().describe("characters per page (default 4000, max 20000)"),
        },
    }, async (args) => {
        try {
            const message = await deps.opencode.getMessage(args.sessionId, args.messageId);
            if (message.parts.length === 0)
                throw new Error("Message has no parts");
            let partIndex = args.part;
            if (partIndex === undefined) {
                let lastText = -1;
                message.parts.forEach((p, i) => {
                    if (p.type === "text" && contentOf(p).length > 0)
                        lastText = i;
                });
                partIndex = lastText >= 0 ? lastText : 0;
            }
            if (partIndex >= message.parts.length)
                throw new Error(`Message has ${message.parts.length} parts`);
            const content = chars(contentOf(message.parts[partIndex]));
            const offset = args.offset ?? 0;
            if (offset > content.length)
                throw new Error(`Offset ${offset} is beyond the ${content.length}-character part`);
            const limit = args.limit ?? 4000;
            const end = Math.min(content.length, offset + limit);
            return okJson({
                sessionId: args.sessionId,
                id: message.id,
                role: message.role,
                ...(message.createdAt !== undefined ? { createdAt: message.createdAt } : {}),
                parts: message.parts.map((p, i) => ({
                    part: i,
                    type: p.type,
                    chars: chars(contentOf(p)).length,
                    ...(p.tool !== undefined ? { tool: p.tool } : {}),
                })),
                page: {
                    part: partIndex,
                    offset,
                    content: content.slice(offset, end).join(""),
                    nextOffset: end < content.length ? end : null,
                },
            });
        }
        catch (err) {
            return errorResult(err);
        }
    });
}
