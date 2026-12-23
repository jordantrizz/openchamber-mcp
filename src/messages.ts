import type { OpenCodeClient, SessionMessage } from "./opencode/types.js";
import { trimMessages, type TrimMessagesResult } from "./trim.js";

export interface RecentMessagesOptions {
  limit: number;
  includeIdle?: boolean;
  includeReasoning?: boolean;
  includeTools?: boolean;
  scanLimit?: number;
}

export interface RecentMessagesResult extends TrimMessagesResult {
  idleOmitted: number;
  scanLimited: boolean;
}

function visible(message: SessionMessage, includeReasoning: boolean, includeTools: boolean): SessionMessage {
  return {
    ...message,
    parts: message.parts.filter((p) => {
      if (!includeReasoning && p.type === "reasoning") return false;
      if (!includeTools && p.type === "tool") return false;
      return true;
    }),
  };
}

export async function readRecentMessages(
  opencode: OpenCodeClient,
  sessionId: string,
  options: RecentMessagesOptions,
): Promise<RecentMessagesResult> {
  const includeIdle = options.includeIdle ?? false;
  const scanLimit = options.scanLimit ?? 1000;
  const wanted = options.limit + 1;
  let cursor: string | undefined;
  let scanned = 0;
  let idleOmitted = 0;
  let scanLimited = false;
  const newest: SessionMessage[] = [];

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
    if (page.next === undefined) break;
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
