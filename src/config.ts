import os from "node:os";
import path from "node:path";

export interface Config {
  projectsDir: string;
  allowedOwners: string[];
  gitBaseUrl: string;
  ghBin: string;
  gitBin: string;
  ghToken?: string;
  githubApiUrl: string;
  opencodeUrl: string;
  opencodeUsername: string;
  opencodePassword?: string;
  opencodeToken?: string;
  opencodeApi: string;
  openchamberUrl?: string;
  openchamberToken?: string;
  transport: "stdio" | "http";
  httpHost: string;
  httpPort: number;
  httpToken?: string;
  startupChecks: boolean;
}

function expandHome(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

function optional(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const projectsDirInput = env.PROJECTS_DIR && env.PROJECTS_DIR.length > 0 ? env.PROJECTS_DIR : "~/projects";
  const owners = (env.ALLOWED_OWNERS ?? "")
    .split(",")
    .map((owner) => owner.trim().toLowerCase())
    .filter((owner) => owner.length > 0);
  const transport = env.MCP_TRANSPORT === "http" ? "http" : "stdio";
  const portRaw = env.MCP_HTTP_PORT;
  const port = portRaw && /^\d+$/.test(portRaw) ? Number(portRaw) : 3333;

  return {
    projectsDir: path.resolve(expandHome(projectsDirInput)),
    allowedOwners: owners,
    gitBaseUrl: env.GIT_BASE_URL && env.GIT_BASE_URL.length > 0 ? env.GIT_BASE_URL : "https://github.com",
    ghBin: env.GH_BIN && env.GH_BIN.length > 0 ? env.GH_BIN : "gh",
    gitBin: env.GIT_BIN && env.GIT_BIN.length > 0 ? env.GIT_BIN : "git",
    ghToken: optional(env.GH_TOKEN),
    githubApiUrl: env.GITHUB_API_URL && env.GITHUB_API_URL.length > 0 ? env.GITHUB_API_URL : "https://api.github.com",
    opencodeUrl: env.OPENCODE_URL && env.OPENCODE_URL.length > 0 ? env.OPENCODE_URL : "http://127.0.0.1:4096",
    opencodeUsername: env.OPENCODE_SERVER_USERNAME && env.OPENCODE_SERVER_USERNAME.length > 0 ? env.OPENCODE_SERVER_USERNAME : "opencode",
    opencodePassword: optional(env.OPENCODE_SERVER_PASSWORD),
    opencodeToken: optional(env.OPENCODE_TOKEN),
    opencodeApi: env.OPENCODE_API && env.OPENCODE_API.length > 0 ? env.OPENCODE_API : "v2",
    openchamberUrl: optional(env.OPENCHAMBER_URL),
    openchamberToken: optional(env.OPENCHAMBER_TOKEN),
    transport,
    httpHost: env.MCP_HTTP_HOST && env.MCP_HTTP_HOST.length > 0 ? env.MCP_HTTP_HOST : "127.0.0.1",
    httpPort: port,
    httpToken: optional(env.MCP_HTTP_TOKEN),
    startupChecks: env.STARTUP_CHECKS?.trim().toLowerCase() !== "off",
  };
}

export function redactedConfig(c: Config): Config {
  return {
    ...c,
    ghToken: c.ghToken ? "set" : "unset",
    opencodePassword: c.opencodePassword ? "set" : "unset",
    opencodeToken: c.opencodeToken ? "set" : "unset",
    openchamberToken: c.openchamberToken ? "set" : "unset",
    httpToken: c.httpToken ? "set" : "unset",
  };
}
