import { z } from "zod";
import { errorResult, okJson } from "./util.js";
export function register(server, ctx) {
    const { deps } = ctx;
    server.registerTool("session_abort", {
        title: "Abort OpenCode session",
        description: "Interrupt a running OpenCode session. " +
            "Limits: it stops the agent only if it is running in the OpenCode server process; it does not delete the session. " +
            'Example: {"sessionId": "ses_abc123"}',
        inputSchema: {
            sessionId: z.string().describe("OpenCode session id"),
        },
    }, async (args) => {
        try {
            await deps.opencode.abort(args.sessionId);
            return okJson({ sessionId: args.sessionId, aborted: true });
        }
        catch (err) {
            return errorResult(err);
        }
    });
}
