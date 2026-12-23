import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { assertAbsent, PathError, resolveInside, resolveReportedWorktree, safeName } from "../src/paths.js";

let base: string;
let outside: string;

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-paths-"));
  outside = await fs.mkdtemp(path.join(os.tmpdir(), "ocmcp-outside-"));
  await fs.symlink(outside, path.join(base, "link"));
});

after(async () => {
  await fs.rm(base, { recursive: true, force: true });
  await fs.rm(outside, { recursive: true, force: true });
});

test("resolveInside resolves base-relative and absolute inputs inside base", async () => {
  assert.equal(await resolveInside(base, undefined), base);
  assert.equal(await resolveInside(base, ""), base);
  assert.equal(await resolveInside(base, "app"), path.join(base, "app"));
  assert.equal(await resolveInside(base, path.join(base, "a", "b")), path.join(base, "a", "b"));
});

test("resolveInside refuses traversal, outside paths and prefix tricks", async () => {
  for (const input of ["../x", "/etc", `${base}-evil`, "a/../../x"]) {
    await assert.rejects(() => resolveInside(base, input), (err: unknown) => {
      assert.ok(err instanceof PathError);
      assert.equal(err.message, `Refused: "${input}" is outside PROJECTS_DIR (${base})`);
      return true;
    });
  }
});

test("resolveInside refuses ~ paths outside base", async () => {
  const input = "~/x";
  await assert.rejects(() => resolveInside(base, input), (err: unknown) => {
    assert.ok(err instanceof PathError);
    assert.equal(err.message, `Refused: "${input}" is outside PROJECTS_DIR (${base})`);
    return true;
  });
});

test("resolveInside refuses symlink escapes", async () => {
  await assert.rejects(() => resolveInside(base, "link/x"), (err: unknown) => {
    assert.ok(err instanceof PathError);
    assert.match(err.message, /outside PROJECTS_DIR/);
    return true;
  });
});

test("assertAbsent refuses an existing directory and file", async () => {
  const dir = path.join(base, "existing-dir");
  const file = path.join(base, "existing-file");
  await fs.mkdir(dir);
  await fs.writeFile(file, "hello");
  for (const existing of [dir, file]) {
    await assert.rejects(() => assertAbsent(existing), (err: unknown) => {
      assert.ok(err instanceof PathError);
      assert.equal(err.message, `Refused: ${existing} already exists; nothing was changed`);
      return true;
    });
  }
  await assert.doesNotReject(() => assertAbsent(path.join(base, "missing")));
});

test("resolveReportedWorktree accepts only server-reported paths for a main checkout inside PROJECTS_DIR", async () => {
  const main = path.join(base, "repo");
  const worktree = path.join(outside, "fix-login");
  assert.equal(
    await resolveReportedWorktree(base, main, worktree, [worktree, path.join(outside, "other")]),
    path.normalize(worktree),
  );
  assert.equal(
    await resolveReportedWorktree(base, main, `${worktree}${path.sep}`, [`${worktree}${path.sep}`]),
    path.normalize(worktree),
  );

  await assert.rejects(
    () => resolveReportedWorktree(base, main, worktree, [path.join(outside, "other")]),
    (err: unknown) => {
      assert.ok(err instanceof PathError);
      assert.match(err.message, /was not reported by the server/);
      return true;
    },
  );
  await assert.rejects(
    () => resolveReportedWorktree(base, main, main, [main]),
    (err: unknown) => {
      assert.ok(err instanceof PathError);
      assert.match(err.message, /was not reported by the server/);
      return true;
    },
  );
  for (const bad of ["", "worktrees/fix-login", "../fix-login"]) {
    await assert.rejects(
      () => resolveReportedWorktree(base, main, bad, [bad]),
      (err: unknown) => {
        assert.ok(err instanceof PathError);
        assert.match(err.message, /not an absolute path/);
        return true;
      },
    );
  }
  await assert.rejects(
    () => resolveReportedWorktree(base, "/etc", worktree, [worktree]),
    (err: unknown) => {
      assert.ok(err instanceof PathError);
      assert.match(err.message, /outside PROJECTS_DIR/);
      return true;
    },
  );
  await assert.rejects(() => resolveInside(base, worktree), PathError);
});

test("safeName allows safe names and refuses unsafe ones", () => {
  assert.equal(safeName("app"), "app");
  assert.equal(safeName("my.app_1-x"), "my.app_1-x");
  for (const bad of ["", ".", "..", "a/b", "a b"]) {
    assert.throws(() => safeName(bad), PathError);
  }
});
