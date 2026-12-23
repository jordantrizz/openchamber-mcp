import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

export interface RecordedOpenChamberRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  authorized: boolean;
}

export interface FakeWorktreeError {
  code: string;
  message: string;
}

export interface FakeWorktreeRow {
  head: string;
  name: string;
  branch: string;
  path: string;
  prunable?: boolean;
  title?: string;
  pinnedAt?: number;
  pinList?: string;
}

export interface FakeWorktreeRepoOptions {
  head?: string;
  root?: string;
  existing?: FakeWorktreeRow[];
  existingBranches?: string[];
  validateErrors?: FakeWorktreeError[];
  createError?: { status: number; body: unknown };
  listError?: { status: number; body: unknown };
  listErrorOnCall?: number;
  rejectTaskTitle?: boolean;
  collision?: boolean;
  nameSuffix?: string;
  omitCreatedFromList?: boolean;
}

export interface FakeOpenChamber {
  url: string;
  requests: RecordedOpenChamberRequest[];
  addWorktreeRepo(directory: string, opts?: FakeWorktreeRepoOptions): void;
  listWorktrees(directory: string): FakeWorktreeRow[];
  close(): Promise<void>;
}

interface WorktreeRepo {
  head: string;
  root: string;
  existingBranches: Set<string>;
  validateErrors: FakeWorktreeError[];
  createError?: { status: number; body: unknown };
  listError?: { status: number; body: unknown };
  listErrorOnCall?: number;
  listCalls: number;
  rejectTaskTitle: boolean;
  collision: boolean;
  nameSuffix: string;
  omitCreatedFromList: boolean;
  worktrees: FakeWorktreeRow[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function repoKey(directory: string): string {
  return path.normalize(directory);
}

export async function startFakeOpenChamber(
  opts: { token?: string; trustRequired?: boolean; failWith?: number } = {},
): Promise<FakeOpenChamber> {
  const requests: RecordedOpenChamberRequest[] = [];
  const repos = new Map<string, WorktreeRepo>();

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const headers: Record<string, string | string[] | undefined> = { ...req.headers };
      delete headers.authorization;
      const authorized =
        opts.token === undefined ? true : req.headers.authorization === `Bearer ${opts.token}`;
      requests.push({
        method: req.method ?? "GET",
        url: req.url ?? "/",
        headers,
        body,
        authorized,
      });

      const send = (status: number, value: unknown): void => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };

      if (!authorized) {
        send(401, { error: "Unauthorized" });
        return;
      }

      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = parsed.pathname;
      let json: Record<string, unknown> = {};
      if (body.length > 0) {
        try {
          const value: unknown = JSON.parse(body);
          if (isRecord(value)) json = value;
        } catch {
          send(400, { error: "Invalid JSON" });
          return;
        }
      }

      if (pathname === "/api/config/settings" && req.method === "GET") {
        send(200, { projects: [] });
        return;
      }
      if (pathname === "/api/projects/session-directory" && req.method === "POST") {
        if (opts.failWith !== undefined) {
          send(opts.failWith, { error: "fake failure" });
          return;
        }
        const directory = typeof json.directory === "string" ? json.directory : "";
        if (opts.trustRequired) {
          send(403, { code: "opencode_trust_required", directory });
          return;
        }
        send(200, {
          project: { id: "proj_openchamber", path: directory },
          directory,
        });
        return;
      }

      if (pathname === "/api/git/worktrees" && req.method === "GET") {
        const directory = parsed.searchParams.get("directory");
        if (!directory) {
          send(400, { error: "directory parameter is required" });
          return;
        }
        const repo = repos.get(repoKey(directory));
        if (repo) {
          repo.listCalls += 1;
          if (
            repo.listError &&
            (repo.listErrorOnCall === undefined || repo.listErrorOnCall === repo.listCalls)
          ) {
            send(repo.listError.status, repo.listError.body);
            return;
          }
        }
        send(200, repo ? repo.worktrees : []);
        return;
      }

      if (
        (pathname === "/api/git/worktrees/validate" ||
          pathname === "/api/git/worktrees/preview" ||
          pathname === "/api/git/worktrees") &&
        req.method === "POST"
      ) {
        const directory = parsed.searchParams.get("directory");
        if (!directory) {
          send(400, { error: "directory parameter is required" });
          return;
        }
        const repo = repos.get(repoKey(directory));
        if (!repo) {
          send(404, { error: "Project not found" });
          return;
        }

        const requestedName =
          typeof json.worktreeName === "string"
            ? json.worktreeName
            : typeof json.name === "string"
              ? json.name
              : "";
        const requestedBranch = typeof json.branchName === "string" ? json.branchName : "";
        const resolveName = (): string => {
          const taken =
            repo.collision ||
            repo.worktrees.some((row) => path.basename(row.path) === requestedName);
          if (requestedName && taken) return `${requestedName}${repo.nameSuffix}`;
          return requestedName || "worktree";
        };
        const resolveBranch = (name: string): string => requestedBranch || `openchamber/${name}`;

        if (pathname === "/api/git/worktrees/validate") {
          const errors = [...repo.validateErrors];
          const branch = requestedBranch;
          if (
            branch &&
            (repo.existingBranches.has(branch) ||
              repo.worktrees.some((row) => row.branch === branch))
          ) {
            if (!errors.some((entry) => entry.code === "branch_exists")) {
              errors.push({ code: "branch_exists", message: `Branch already exists: ${branch}` });
            }
          }
          send(200, {
            ok: errors.length === 0,
            errors,
            resolved: { mode: "new", localBranch: branch || null },
          });
          return;
        }

        if (pathname === "/api/git/worktrees/preview") {
          const name = resolveName();
          const branch = resolveBranch(name);
          send(200, { name, branch, path: path.join(repo.root, name) });
          return;
        }

        if (repo.rejectTaskTitle && typeof json.taskTitle === "string") {
          send(400, { error: "Unknown field: taskTitle", code: "invalid_request" });
          return;
        }
        if (repo.createError) {
          send(repo.createError.status, repo.createError.body);
          return;
        }
        const name = resolveName();
        const branch = resolveBranch(name);
        if (requestedBranch && repo.existingBranches.has(requestedBranch)) {
          send(400, {
            error: `Branch already exists: ${requestedBranch}`,
            code: "branch_exists",
          });
          return;
        }
        const row: FakeWorktreeRow = {
          head: repo.head,
          name,
          branch,
          path: path.join(repo.root, name),
          prunable: false,
          ...(typeof json.taskTitle === "string" && json.taskTitle.length > 0
            ? { title: json.taskTitle }
            : {}),
        };
        if (!repo.omitCreatedFromList) repo.worktrees.push(row);
        send(200, {
          head: row.head,
          name: row.name,
          branch: row.branch,
          path: row.path,
          directoryCreated: true,
          bootstrapStatus: { status: "ready" },
          branchCreated: true,
        });
        return;
      }

      send(404, { error: "Not found" });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    addWorktreeRepo(directory: string, options: FakeWorktreeRepoOptions = {}): void {
      const head = options.head ?? "a".repeat(40);
      repos.set(repoKey(directory), {
        head,
        root: options.root ?? path.join(os.tmpdir(), "ocmcp-worktrees", path.basename(directory)),
        existingBranches: new Set(options.existingBranches ?? []),
        validateErrors: options.validateErrors ? [...options.validateErrors] : [],
        ...(options.createError !== undefined ? { createError: options.createError } : {}),
        ...(options.listError !== undefined ? { listError: options.listError } : {}),
        ...(options.listErrorOnCall !== undefined ? { listErrorOnCall: options.listErrorOnCall } : {}),
        listCalls: 0,
        rejectTaskTitle: options.rejectTaskTitle === true,
        collision: options.collision === true,
        nameSuffix: options.nameSuffix ?? "-abc123",
        omitCreatedFromList: options.omitCreatedFromList === true,
        worktrees: options.existing ? options.existing.map((row) => ({ ...row })) : [],
      });
    },
    listWorktrees(directory: string): FakeWorktreeRow[] {
      const repo = repos.get(repoKey(directory));
      return repo ? repo.worktrees.map((row) => ({ ...row })) : [];
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
