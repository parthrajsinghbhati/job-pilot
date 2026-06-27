import { logger } from '../utils/logger';

type Task = () => Promise<void>;

interface QueuedJob {
  id: string;
  name: string;
  task: Task;
}

/**
 * A minimal in-process FIFO task queue with bounded concurrency.
 *
 * It moves long-running work (scraping + scoring) off the HTTP request path so
 * endpoints return immediately, while preventing the process from launching too
 * many concurrent Puppeteer/LLM pipelines at once.
 *
 * This is intentionally a thin abstraction: it can be swapped for a durable
 * queue (e.g. BullMQ + Redis) without changing the calling code, by replacing
 * the `enqueue` implementation with a producer that pushes to Redis and adding
 * a separate worker process that consumes it.
 */
class TaskQueue {
  private queue: QueuedJob[] = [];
  private active = 0;
  private seq = 0;

  constructor(private readonly concurrency = 1) {}

  enqueue(name: string, task: Task): string {
    const id = `${name}-${++this.seq}`;
    this.queue.push({ id, name, task });
    logger.info({ jobId: id, queued: this.queue.length }, 'job enqueued');
    this.drain();
    return id;
  }

  get pending(): number {
    return this.queue.length;
  }

  private drain(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.active++;
      this.run(job);
    }
  }

  private async run(job: QueuedJob): Promise<void> {
    const start = Date.now();
    logger.info({ jobId: job.id }, 'job started');
    try {
      await job.task();
      logger.info({ jobId: job.id, ms: Date.now() - start }, 'job finished');
    } catch (err) {
      logger.error({ jobId: job.id, err }, 'job failed');
    } finally {
      this.active--;
      this.drain();
    }
  }
}

const concurrency = Number(process.env.QUEUE_CONCURRENCY || 1);
export const jobQueue = new TaskQueue(concurrency);
