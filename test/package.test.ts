import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

test("npm pack ships dist/index.js and package.json, not src or test", async () => {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const { stdout } = await execFileAsync(npm, ["pack", "--dry-run", "--json"], {
    cwd: process.cwd(),
    maxBuffer: 16 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout) as Array<{ files?: Array<{ path?: string }> }>;
  assert.ok(Array.isArray(parsed) && parsed.length > 0, "npm pack returned a package entry");
  const files = (parsed[0].files ?? [])
    .map((file) => file.path)
    .filter((file): file is string => typeof file === "string");
  assert.ok(files.includes("dist/index.js"), "dist/index.js is packed");
  assert.ok(files.includes("package.json"), "package.json is packed");
  assert.ok(
    files.every((file) => !file.startsWith("src/") && !file.startsWith("test/")),
    `src/ or test/ leaked into the package: ${files.filter((f) => f.startsWith("src/") || f.startsWith("test/")).join(", ")}`,
  );
});
