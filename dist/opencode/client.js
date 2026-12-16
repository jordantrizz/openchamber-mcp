import { OpenCodeV2Client } from "./v2.js";
export { OpenCodeError } from "./types.js";
export function createOpenCodeClient(config, fetchImpl = fetch, options = {}) {
    const api = config.opencodeApi ?? "v2";
    if (api === "v1") {
        throw new Error("OpenCode API v1 is not implemented; set OPENCODE_API=v2");
    }
    if (api !== "v2") {
        throw new Error(`Unsupported OPENCODE_API "${api}"; set OPENCODE_API=v2`);
    }
    return new OpenCodeV2Client(config, fetchImpl, options);
}
