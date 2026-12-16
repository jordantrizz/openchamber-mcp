import assert from "node:assert/strict";
import { test } from "node:test";
import { JobRegistry, type Job } from "../src/jobs.js";

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

test("start returns a running job synchronously and finishes with its result", async () => {
  const registry = new JobRegistry();
  let release!: (value: { ok: boolean }) => void;
  const job = registry.start("test_kind", (_update) => new Promise((resolve) => { release = resolve; }));
  assert.equal(job.state, "running");
  assert.equal(job.kind, "test_kind");
  assert.match(job.id, /^job_[0-9a-f]{12}$/);
  assert.equal(job.progress.done, 0);
  assert.equal(typeof job.startedAt, "string");
  release({ ok: true });
  await tick();
  assert.equal(job.state, "done");
  assert.deepEqual(job.result, { ok: true });
  assert.equal(typeof job.finishedAt, "string");
});

test("a throwing job becomes failed and strips credentials from the error", async () => {
  const registry = new JobRegistry();
  const job = registry.start("boom", async () => {
    throw new Error("clone failed for https://u:p@host/x");
  });
  await tick();
  assert.equal(job.state, "failed");
  assert.equal(job.error, "clone failed for https://host/x");
  assert.equal(typeof job.finishedAt, "string");
});

test("update changes progress", async () => {
  const registry = new JobRegistry();
  let updateProgress!: (p: Partial<Job["progress"]>) => void;
  let finish!: () => void;
  const job: Job = registry.start("progress", (update) => {
    updateProgress = update;
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  updateProgress({ total: 3, done: 1, message: "one" });
  assert.equal(job.progress.total, 3);
  assert.equal(job.progress.done, 1);
  assert.equal(job.progress.message, "one");
  finish();
  await tick();
  assert.equal(job.state, "done");
  assert.deepEqual(job.progress, { total: 3, done: 1, message: "one" });
});

test("list returns jobs newest first and get finds by id", () => {
  const registry = new JobRegistry();
  const first = registry.start("a", async () => 1);
  const second = registry.start("b", async () => 2);
  const list = registry.list();
  assert.deepEqual(list.map((job) => job.id), [second.id, first.id]);
  assert.equal(registry.get(first.id)?.kind, "a");
  assert.equal(registry.get("job_missing"), undefined);
});

test("keep drops the oldest finished jobs", async () => {
  const registry = new JobRegistry({ keep: 2 });
  const first = registry.start("a", async () => 1);
  await tick();
  const second = registry.start("b", async () => 2);
  await tick();
  const third = registry.start("c", async () => 3);
  await tick();
  assert.deepEqual(
    registry.list().map((job) => job.id),
    [third.id, second.id],
  );
  assert.equal(registry.get(first.id), undefined);
});
