import type { Config } from "./config.js";
import { safeName } from "./paths.js";

export interface RepoSpec {
  owner: string;
  name: string;
  cloneUrl: string;
  displayUrl: string;
}

export function parseRepo(input: string, config: Config): RepoSpec {
  const base = config.gitBaseUrl.replace(/\/+$/, "");
  let rest: string;

  if (input.startsWith("git@") || input.startsWith("ssh://")) {
    throw new Error("Refused: ssh and git@ repository inputs are not supported");
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
    let parsed: URL;
    try {
      parsed = new URL(input);
    } catch {
      throw new Error(`Refused: invalid repository URL "${input}"`);
    }
    if (parsed.username || parsed.password) {
      throw new Error("Refused: repository URLs with credentials are not supported");
    }
    if (parsed.search || parsed.hash) {
      throw new Error(`Refused: repository URL must not include a query or fragment: "${input}"`);
    }
    if (!input.startsWith(base + "/")) {
      throw new Error(`Refused: only repositories at ${base} are supported`);
    }
    rest = input.slice(base.length + 1);
  } else {
    rest = input;
  }

  if (rest.endsWith("/")) rest = rest.slice(0, -1);
  if (rest.endsWith(".git")) rest = rest.slice(0, -4);

  const parts = rest.split("/");
  if (parts.length > 2) {
    throw new Error(`Refused: extra path segments in repository "${input}"`);
  }
  if (parts.length !== 2) {
    throw new Error(`Refused: repository must be owner/name or ${base}/owner/name`);
  }

  const [owner, name] = parts;
  safeName(owner);
  safeName(name);

  const cloneUrl = `${base}/${owner}/${name}.git`;
  return { owner, name, cloneUrl, displayUrl: cloneUrl };
}

export function assertOwnerAllowed(owner: string, config: Config): void {
  if (config.allowedOwners.length === 0) return;
  if (!config.allowedOwners.includes(owner.toLowerCase())) {
    throw new Error(`Refused: owner "${owner}" is not in ALLOWED_OWNERS`);
  }
}
