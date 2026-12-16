import crypto from "node:crypto";
import { stripCredentials } from "./git.js";

export type JobState = "running" | "done" | "failed";

export interface Job<R = unknown> {
  id: string;
  kind: string;
  state: JobState;
  startedAt: string;
  finishedAt?: string;
  progress: { total?: number; done: number; message?: string };
  result?: R;
  error?: string;
}

export class JobRegistry {
  private readonly keep: number;
  private readonly jobs: Job[] = [];

  constructor(opts: { keep?: number } = {}) {
    this.keep = opts.keep ?? 50;
  }

  start<R>(
    kind: string,
    run: (update: (p: Partial<Job["progress"]>) => void) => Promise<R>,
  ): Job<R> {
    const job: Job<R> = {
      id: `job_${crypto.randomBytes(6).toString("hex")}`,
      kind,
      state: "running",
      startedAt: new Date().toISOString(),
      progress: { done: 0 },
    };
    this.jobs.unshift(job);

    const update = (p: Partial<Job["progress"]>): void => {
      Object.assign(job.progress, p);
    };

    void (async () => {
      try {
        const result = await run(update);
        job.result = result;
        job.state = "done";
        job.finishedAt = new Date().toISOString();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        job.error = stripCredentials(message);
        job.state = "failed";
        job.finishedAt = new Date().toISOString();
      }
      this.prune();
    })();

    this.prune();
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.find((job) => job.id === id);
  }

  list(): Job[] {
    return [...this.jobs];
  }

  private prune(): void {
    for (let i = this.jobs.length - 1; i >= 0 && this.jobs.length > this.keep; i--) {
      if (this.jobs[i].state !== "running") this.jobs.splice(i, 1);
    }
  }
}
