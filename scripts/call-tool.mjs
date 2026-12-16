#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const POLL_MS = 2000;
const MAX_WAIT_MS = 30 * 60 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}

async function main() {
  const argv = process.argv.slice(2).filter((arg) => arg !== "--wait");
  const wait = process.argv.slice(2).includes("--wait");
  const [tool, rawArgs] = argv;
  if (!tool) {
    process.stderr.write("Usage: node scripts/call-tool.mjs [--wait] <tool> '<json-args>'\n");
    process.exit(2);
  }
  let args = {};
  if (rawArgs !== undefined) {
    try {
      const parsed = JSON.parse(rawArgs);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("arguments must be a JSON object");
      }
      args = parsed;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Invalid JSON arguments: ${message}\n`);
      process.exit(2);
    }
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const entry = path.resolve(scriptDir, "..", "dist", "index.js");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: process.env,
    stderr: "inherit",
  });
  const client = new Client({ name: "openchamber-mcp-call-tool", version: "0.0.0" });
  let exitCode = 0;
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: tool, arguments: args });
    const text = resultText(result);
    if (result.isError) {
      process.stdout.write(text + "\n");
      exitCode = 1;
      return;
    }

    if (wait) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      if (parsed && typeof parsed.job_id === "string") {
        const deadline = Date.now() + MAX_WAIT_MS;
        for (;;) {
          const statusResult = await client.callTool({
            name: "job_status",
            arguments: { job_id: parsed.job_id },
          });
          const statusText = resultText(statusResult);
          if (statusResult.isError) {
            process.stdout.write(statusText + "\n");
            exitCode = 1;
            return;
          }
          let status;
          try {
            status = JSON.parse(statusText);
          } catch {
            process.stdout.write(statusText + "\n");
            exitCode = 1;
            return;
          }
          if (status.state === "done") {
            process.stdout.write(statusText + "\n");
            return;
          }
          if (status.state === "failed") {
            process.stdout.write(statusText + "\n");
            exitCode = 1;
            return;
          }
          if (Date.now() >= deadline) {
            process.stderr.write(`Timed out after 30 minutes waiting for job ${parsed.job_id}\n`);
            process.stdout.write(statusText + "\n");
            exitCode = 1;
            return;
          }
          await sleep(POLL_MS);
        }
      }
    }

    process.stdout.write(text + "\n");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${message}\n`);
    exitCode = 1;
  } finally {
    await client.close().catch(() => {});
    process.exitCode = exitCode;
  }
}

await main();
