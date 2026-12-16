import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMessage } from "../src/opencode/types.js";
import { trimMessages } from "../src/trim.js";

function textMessage(id: string, text: string): SessionMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] };
}

test("default limit keeps the last 10 of 30 messages and reports 20 omitted", () => {
  const messages = Array.from({ length: 30 }, (_, i) => textMessage(`msg_${i + 1}`, `hello ${i + 1}`));
  const result = trimMessages(messages);
  assert.equal(result.messages.length, 10);
  assert.deepEqual(
    result.messages.map((m) => m.id),
    Array.from({ length: 10 }, (_, i) => `msg_${i + 21}`),
  );
  assert.equal(result.omitted, 20);
  assert.equal(result.truncated, true);
});

test("a 10000-char tool output is cut to 2000 chars plus the suffix", () => {
  const longOutput = "x".repeat(10000);
  const messages: SessionMessage[] = [
    {
      id: "msg_tool",
      role: "assistant",
      parts: [{ type: "tool", tool: "bash", output: longOutput }],
    },
  ];
  const result = trimMessages(messages);
  assert.equal(result.messages[0].parts[0].output, `${"x".repeat(2000)}… [cut 8000 chars]`);
  assert.equal(result.truncated, true);
});

test("a total over 20000 chars drops oldest messages until it fits", () => {
  const messages = Array.from({ length: 10 }, (_, i) => textMessage(`msg_${i + 1}`, "a".repeat(3000)));
  const result = trimMessages(messages, { limit: 20, maxPartChars: 100000, maxTotalChars: 20000 });
  assert.ok(result.messages.length < 10);
  assert.ok(JSON.stringify(result.messages).length <= 20000);
  assert.equal(result.messages[result.messages.length - 1].id, "msg_10");
  assert.equal(result.truncated, true);
  assert.ok(result.omitted > 0);
});

test("trimMessages does not mutate the input", () => {
  const messages = Array.from({ length: 15 }, (_, i) =>
    textMessage(`msg_${i + 1}`, i === 14 ? "y".repeat(5000) : "short"),
  );
  const snapshot = JSON.stringify(messages);
  const result = trimMessages(messages, { limit: 5, maxPartChars: 100 });
  assert.equal(JSON.stringify(messages), snapshot);
  assert.equal(result.messages.length, 5);
  assert.ok(result.messages[4].parts[0].text?.endsWith("[cut 4900 chars]"));
});
