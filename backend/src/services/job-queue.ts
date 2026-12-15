import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('job-queue');

/**
 * In-process FIFO queue with bounded concurrency. Browser automation is
 * memory-heavy, so by default only one job runs at a time and the rest wait.
 */
export class JobQueue {
  private readonly waiting: Array<{ id: string; run: () => Promise<void> }> = [];
  private running = 0;

  constructor(
    private readonly concurrency = config.jobs.concurrency,
    private readonly maxSize = config.jobs.maxQueueSize,
  ) {}

  get size(): number {
    return this.waiting.length;
  }

  get active(): number {
    return this.running;
  }

  isFull(): boolean {
    return this.waiting.length >= this.maxSize;
  }

  position(id: string): number {
    return this.waiting.findIndex((w) => w.id === id) + 1;
  }

  enqueue(id: string, run: () => Promise<void>): void {
    this.waiting.push({ id, run });
    this.pump();
  }

  private pump(): void {
    while (this.running < this.concurrency && this.waiting.length > 0) {
      const next = this.waiting.shift()!;
      this.running++;
      next
        .run()
        .catch((error) => log.error(`Job ${next.id} crashed outside its handler`, error))
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }
}
