import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { OwnerRepo } from "../../src/github.js";

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function makeFakeGh(
  dir: string,
  repos: OwnerRepo[],
  opts: { failWith?: string; authFailWith?: string; login?: string } = {},
): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "repos.json"), JSON.stringify(repos), "utf8");
  const failBlock =
    opts.failWith !== undefined
      ? `  printf '%s\\n' ${shQuote(opts.failWith)} >&2\n  exit 1\n`
      : "";
  const login = opts.login ?? "fake-user";
  const authBlock =
    opts.authFailWith !== undefined
      ? `  printf '%s\\n' ${shQuote(opts.authFailWith)} >&2\n  exit 1\n`
      : `  printf '%s\\n' ${shQuote(`Logged in to github.com account ${login} (keyring)`)} >&2\n  exit 0\n`;
  const script = `#!/bin/sh
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
printf '%s\\n' "$*" >> "$DIR/calls.log"
if [ -n "$GH_TOKEN" ]; then
  echo "GH_TOKEN=set" >> "$DIR/env.log"
fi
if [ "$1" = "--version" ]; then
  echo "gh version 0.0.0-test"
  exit 0
fi
if [ "$1" = "auth" ]; then
${authBlock}fi
if [ "$1" = "api" ] && [ "$2" = "user" ]; then
  printf '%s\\n' ${shQuote(login)}
  exit 0
fi
if [ "$1" = "repo" ] && [ "$2" = "list" ]; then
  shift 2
  shift
  limit=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --limit)
        limit="$2"
        shift 2
        ;;
      *)
        shift
        ;;
    esac
  done
${failBlock}  node -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const n=Number(process.argv[2]);process.stdout.write(JSON.stringify(a.slice(0,n))+"\\n");' "$DIR/repos.json" "\${limit:-999999}"
  exit 0
fi
exit 0
`;
  const ghPath = path.join(dir, "gh");
  await fs.writeFile(ghPath, script, { mode: 0o755 });
  await fs.chmod(ghPath, 0o755);
  return ghPath;
}

export interface FakeGitHubRequest {
  method: string;
  url: string;
  authorization: boolean;
}

export interface FakeGitHubApi {
  url: string;
  requests: FakeGitHubRequest[];
  close(): Promise<void>;
}

export async function startFakeGitHubApi(repos: OwnerRepo[]): Promise<FakeGitHubApi> {
  const requests: FakeGitHubRequest[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push({
      method: req.method ?? "GET",
      url: req.url ?? "/",
      authorization: req.headers.authorization !== undefined,
    });
    const match = url.pathname.match(/^\/users\/([^/]+)\/repos$/);
    if (match && req.method === "GET") {
      const perPageRaw = url.searchParams.get("per_page");
      const pageRaw = url.searchParams.get("page");
      const perPage =
        perPageRaw && /^\d+$/.test(perPageRaw) && Number(perPageRaw) > 0
          ? Number(perPageRaw)
          : 100;
      const page = pageRaw && /^\d+$/.test(pageRaw) && Number(pageRaw) > 0 ? Number(pageRaw) : 1;
      const start = (page - 1) * perPage;
      const slice = repos.slice(start, start + perPage).map((repo) => ({
        name: repo.name,
        fork: repo.isFork,
        archived: repo.isArchived,
      }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(slice));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "Not Found" }));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
