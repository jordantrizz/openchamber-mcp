import crypto from "node:crypto";
import { stripCredentials } from "./git.js";
export class JobRegistry {
    keep;
    jobs = [];
    constructor(opts = {}) {
        this.keep = opts.keep ?? 50;
    }
    start(kind, run) {
        const job = {
            id: `job_${crypto.randomBytes(6).toString("hex")}`,
            kind,
            state: "running",
            startedAt: new Date().toISOString(),
            progress: { done: 0 },
        };
        this.jobs.unshift(job);
        const update = (p) => {
            Object.assign(job.progress, p);
        };
        void (async () => {
            try {
                const result = await run(update);
                job.result = result;
                job.state = "done";
                job.finishedAt = new Date().toISOString();
            }
            catch (err) {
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
    get(id) {
        return this.jobs.find((job) => job.id === id);
    }
    list() {
        return [...this.jobs];
    }
    prune() {
        for (let i = this.jobs.length - 1; i >= 0 && this.jobs.length > this.keep; i--) {
            if (this.jobs[i].state !== "running")
                this.jobs.splice(i, 1);
        }
    }
}
