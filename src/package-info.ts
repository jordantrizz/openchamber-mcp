import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export function loadPackage(): { name: string; version: string } {
  for (const candidate of ["../package.json", "../../package.json"]) {
    try {
      const pkg = require(candidate) as { name?: unknown; version?: unknown };
      if (typeof pkg.version === "string") return { name: "openchamber-mcp", version: pkg.version };
    } catch {
      // try the next path (dist/ vs build-test/src/)
    }
  }
  return { name: "openchamber-mcp", version: "unknown" };
}
