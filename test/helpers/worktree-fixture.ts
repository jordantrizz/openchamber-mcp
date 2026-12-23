import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { loadConfig } from "../../src/config.js";
import {
  startFakeOpenChamber,
  type FakeOpenChamber,
  type FakeWorktreeRepoOptions,
} from "./fake-openchamber.js";
import { startFakeOpenCode, type FakeOpenCode } from "./fake-opencode.js";
import { makeWorkingRepo, type WorkingRepo } from "./git-fixtures.js";
import { connect } from "./mcp.js";

export const TOKEN = "oc-secret-token-xyz";
export const OPENCODE_PASSWORD = "pw-secret-value-xyz";

export interface WorktreeFixture {
  root: string;
  projects: string;
  worktrees: string;
  repo: WorkingRepo;
  fakeOpenCode: FakeOpenCode;
  fakeOpenChamber: FakeOpenChamber;
  client: Client;
  close(): Promise<void>;
}

export async function makeWorktreeFixture(options: {
  dirty?: boolean;
  env?: NodeJS.ProcessEnv;
  fakeOpenCode?: Parameters<typeof startFakeOpenCode>[0];
  fakeOpenChamber?: Parameters<typeof startFakeOpenChamber>[0];
  worktreeRepo?: FakeWorktreeRepoOptions;
} = {}): Promise<WorktreeFixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-wt-sessions-"));
  const projects = path.join(root, "projects");
  const worktrees = path.join(root, "worktrees");
  await fs.mkdir(projects);
  const repo = await makeWorkingRepo(
    projects,
    "acme-repo",
    options.dirty === true
      ? { dirty: { staged: "staged\n", unstaged: "dirty\n", untracked: "untracked\n" } }
      : {},
  );
  const fakeOpenChamber = await startFakeOpenChamber({ token: TOKEN, ...options.fakeOpenChamber });
  const fakeOpenCode = await startFakeOpenCode({ password: OPENCODE_PASSWORD, ...options.fakeOpenCode });
  fakeOpenChamber.addWorktreeRepo(repo.path, {
    head: repo.head,
    root: worktrees,
    ...options.worktreeRepo,
  });
  const client = await connect(
    loadConfig({
      PROJECTS_DIR: projects,
      OPENCODE_URL: fakeOpenCode.url,
      OPENCODE_SERVER_PASSWORD: OPENCODE_PASSWORD,
      OPENCHAMBER_URL: fakeOpenChamber.url,
      OPENCHAMBER_TOKEN: TOKEN,
      ...options.env,
    }),
    { sessionWait: { pollMs: 10 } },
  );
  return {
    root,
    projects,
    worktrees,
    repo,
    fakeOpenCode,
    fakeOpenChamber,
    client,
    async close(): Promise<void> {
      await client.close().catch(() => {});
      await fakeOpenCode.close();
      await fakeOpenChamber.close();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

export async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; text: string; json: any }> {
  const result = await client.callTool({ name, arguments: args });
  const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
  const text = content.map((item) => item.text ?? "").join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { isError: result.isError === true, text, json };
}

export function sessionCreateRequests(fake: FakeOpenChamber): Array<{
  method: string;
  url: string;
  body: Record<string, unknown>;
  authorized: boolean;
}> {
  return fake.requests.map((request) => ({
    method: request.method,
    url: request.url,
    body: request.body.length > 0 ? (JSON.parse(request.body) as Record<string, unknown>) : {},
    authorized: request.authorized,
  }));
}
