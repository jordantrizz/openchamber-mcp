import type { Config } from "../config.js";
import type { OpenCodeClient } from "./types.js";
import { OpenCodeV2Client, type OpenCodeV2ClientOptions } from "./v2.js";

export type {
  CreateSessionInput,
  MessagePart,
  OpenCodeClient,
  OpenCodeHealth,
  PromptInput,
  SessionInfo,
  SessionMessage,
  SessionState,
  SessionStatus,
} from "./types.js";
export { OpenCodeError } from "./types.js";

export type OpenCodeClientOptions = OpenCodeV2ClientOptions;

export function createOpenCodeClient(
  config: Config,
  fetchImpl: typeof fetch = fetch,
  options: OpenCodeClientOptions = {},
): OpenCodeClient {
  const api = config.opencodeApi ?? "v2";
  if (api === "v1") {
    throw new Error("OpenCode API v1 is not implemented; set OPENCODE_API=v2");
  }
  if (api !== "v2") {
    throw new Error(`Unsupported OPENCODE_API "${api}"; set OPENCODE_API=v2`);
  }
  return new OpenCodeV2Client(config, fetchImpl, options);
}
