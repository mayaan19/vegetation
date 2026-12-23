import { type Task, type TaskResults, runTask } from "./ProceduralGenerator";
import GeneratorWorker from "./generator.worker?worker&inline";

interface Job {
  id: number;
  task: Task;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

/** Small worker pool. Falls back to cooperative main-thread execution when workers are unavailable. */
export class WorkerPool {
  private idle: Worker[] = [];
  private all: Worker[] = [];
  private queue: Job[] = [];
  private active = new Map<number, Job>();
  private nextId = 1;
  private inline = false;

  constructor(size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1))) {
    try {
      for (let i = 0; i < size; i++) {
        const w = new GeneratorWorker();
        w.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
          const job = this.active.get(e.data.id);
          this.active.delete(e.data.id);
          this.idle.push(w);
          if (job) {
            if (e.data.error) job.reject(new Error(e.data.error));
            else job.resolve(e.data.result as never);
          }
          this.pump();
        };
        w.onerror = (e) => {
          e.preventDefault();
          this.fallback();
        };
        this.all.push(w);
        this.idle.push(w);
      }
    } catch {
      this.fallback();
    }
  }

  /** Whether queued work really runs beside the main task rather than after it. */
  get parallel(): boolean {
    return !this.inline && this.all.length > 1;
  }

  /** Urgent tasks jump the queue, so speculative growth never delays the step everything waits for. */
  run<T extends Task>(task: T, urgent = false): Promise<TaskResults[T["type"]]> {
    return new Promise((resolve, reject) => {
      const job: Job = { id: this.nextId++, task, resolve: resolve as (value: never) => void, reject };
      if (urgent) this.queue.unshift(job);
      else this.queue.push(job);
      this.pump();
    });
  }

  dispose() {
    for (const w of this.all) w.terminate();
    this.all = [];
    this.idle = [];
    this.queue = [];
    this.active.clear();
  }

  private pump() {
    if (this.inline) {
      const job = this.queue.shift();
      if (!job) return;
      setTimeout(() => {
        try {
          job.resolve(runTask(job.task) as never);
        } catch (error) {
          job.reject(error as Error);
        }
        this.pump();
      }, 0);
      return;
    }
    while (this.queue.length && this.idle.length) {
      const job = this.queue.shift()!;
      const w = this.idle.pop()!;
      this.active.set(job.id, job);
      w.postMessage({ id: job.id, task: job.task });
    }
  }

  private fallback() {
    if (this.inline) return;
    this.inline = true;
    for (const w of this.all) w.terminate();
    this.queue = [...this.active.values(), ...this.queue];
    this.active.clear();
    this.idle = [];
    this.pump();
  }
}
