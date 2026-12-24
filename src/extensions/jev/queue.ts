const MAX_QUEUED_REVIEWS = 16;

interface ReviewJob {
  readonly key: string;
  readonly dependencies?: readonly string[];
  readonly signal?: AbortSignal;
  readonly run: (signal: AbortSignal) => Promise<void>;
}

interface QueuedReview extends ReviewJob {
  readonly controller: AbortController;
  readonly signal: AbortSignal;
}

export class JevReviewQueue {
  private readonly queued = new Map<string, QueuedReview>();
  private readonly running = new Map<QueuedReview, Promise<void>>();
  private readonly waiting = new Map<QueuedReview, Promise<void>>();
  private readonly limit: () => number;
  private failures: unknown[] = [];

  constructor(limit: () => number = () => 1) {
    this.limit = limit;
  }

  enqueue(job: ReviewJob): Promise<void> | undefined {
    this.invalidate(job.key);
    const controller = new AbortController();
    const signal =
      job.signal === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, job.signal]);
    const review = { ...job, controller, signal };
    if (this.queued.size >= MAX_QUEUED_REVIEWS) {
      const wait = this.enqueueWhenReady(review);
      this.waiting.set(review, wait);
      return wait;
    }
    this.queued.set(job.key, review);
    this.pump();
    return undefined;
  }

  invalidate(path: string): void {
    for (const [key, job] of this.queued) {
      if (matches(job, path)) {
        job.controller.abort();
        this.queued.delete(key);
      }
    }
    for (const job of this.waiting.keys()) {
      if (matches(job, path)) {
        job.controller.abort();
      }
    }
    for (const job of this.running.keys()) {
      if (matches(job, path)) {
        job.controller.abort();
      }
    }
  }

  cancel(): void {
    for (const job of this.running.keys()) {
      job.controller.abort();
    }
    for (const job of this.queued.values()) {
      job.controller.abort();
    }
    this.queued.clear();
    for (const job of this.waiting.keys()) {
      job.controller.abort();
    }
    this.waiting.clear();
    this.failures = [];
  }

  async drain(timeoutMs?: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted === true) {
      return;
    }
    if (timeoutMs === undefined && signal === undefined) {
      await this.drainAll();
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const stop = new Promise<void>((resolve) => {
      if (timeoutMs !== undefined) {
        timer = setTimeout(resolve, timeoutMs);
      }
      if (signal !== undefined) {
        onAbort = resolve;
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    try {
      await Promise.race([this.drainAll(), stop]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (signal !== undefined && onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  private async enqueueWhenReady(job: QueuedReview): Promise<void> {
    try {
      while (
        this.queued.size >= MAX_QUEUED_REVIEWS &&
        this.running.size > 0 &&
        !job.signal.aborted
      ) {
        await Promise.race([...this.running.values()]);
      }
      if (!job.signal.aborted) {
        this.queued.set(job.key, job);
        this.pump();
      }
    } finally {
      this.waiting.delete(job);
    }
  }

  private async drainAll(): Promise<void> {
    while (this.running.size > 0 || this.waiting.size > 0) {
      const pending = [...this.running.values(), ...this.waiting.values()];
      if (pending.length === 0) {
        break;
      }
      await Promise.race(pending);
    }
    if (this.failures.length > 0) {
      const failures = this.failures;
      this.failures = [];
      throw new AggregateError(failures, 'Jev background review failed');
    }
  }

  private pump(): void {
    const limit = Math.max(1, Math.floor(this.limit()));
    while (this.running.size < limit && this.queued.size > 0) {
      const next = this.queued.entries().next().value;
      if (next === undefined) {
        return;
      }
      const [key, job] = next;
      this.queued.delete(key);
      if (job.signal.aborted) {
        continue;
      }
      const promise = Promise.resolve()
        .then(() => (job.signal.aborted ? undefined : job.run(job.signal)))
        .catch((error: unknown) => {
          if (!job.signal.aborted) {
            this.failures.push(error);
          }
        })
        .finally(() => {
          this.running.delete(job);
          this.pump();
        });
      this.running.set(job, promise);
    }
  }
}

function matches(job: ReviewJob, path: string): boolean {
  return job.key === path || job.dependencies?.includes(path) === true;
}
