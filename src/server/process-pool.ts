import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import type { DiscussionWorkerJob } from './discussion-worker.ts';

type WorkerState = 'idle' | 'running' | 'done' | 'error';

interface PollResult {
  type: 'poll_result';
  jobId: string;
  cursor: number;
  chunks: string[];
  status: WorkerState;
  text: string;
  error: string | null;
}

interface Slot {
  index: number;
  child: ChildProcess | null;
  current: RunningJob | null;
  handlers: PoolHandlers | null;
  waiter: {
    jobId: string;
    resolve: (result: PollResult) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  } | null;
}

interface RunningJob {
  id: string;
  ordinal: number;
  payload: DiscussionWorkerJob;
  cursor: number;
  startedAt: number;
  emitted: string[];
}

export interface PoolJob {
  id: string;
  ordinal: number;
  payload: Omit<DiscussionWorkerJob, 'jobId'>;
}

export interface PoolHandlers {
  onStart?: (job: PoolJob) => void | Promise<void>;
  onDelta: (jobId: string, text: string) => void | Promise<void>;
  onDone: (jobId: string, text: string) => void | Promise<void>;
  onError: (jobId: string, error: string) => void | Promise<void>;
}

const WORKER_PATH =
  process.env.DISCUSSION_WORKER_PATH ?? path.join(process.cwd(), 'src/server/discussion-worker.ts');

function poolSize(): number {
  const value = Number(process.env.DISCUSSION_WORKER_POOL_SIZE ?? 4);
  if (!Number.isFinite(value)) return 4;
  return Math.max(1, Math.min(16, Math.floor(value)));
}

function pollIntervalMs(): number {
  const value = Number(process.env.DISCUSSION_POLL_INTERVAL_MS ?? 250);
  if (!Number.isFinite(value)) return 250;
  return Math.max(50, Math.floor(value));
}

function pollTimeoutMs(): number {
  const value = Number(process.env.DISCUSSION_POLL_TIMEOUT_MS ?? 5000);
  if (!Number.isFinite(value)) return 5000;
  return Math.max(500, Math.floor(value));
}

function jobTimeoutMs(): number {
  const value = Number(process.env.DISCUSSION_WORKER_TIMEOUT_MS ?? 120000);
  if (!Number.isFinite(value)) return 120000;
  return Math.max(1000, Math.floor(value));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class DiscussionProcessPool {
  private slots: Slot[] = [];

  private ensureSlots(): void {
    if (this.slots.length > 0) return;
    this.slots = Array.from({ length: poolSize() }, (_, index) => ({
      index,
      child: null,
      current: null,
      handlers: null,
      waiter: null,
    }));
  }

  private spawn(slot: Slot): ChildProcess {
    if (slot.child) return slot.child;

    const child = spawn(process.execPath, [WORKER_PATH], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });

    child.on('message', (message: unknown) => {
      const poll = message as PollResult;
      if (poll?.type !== 'poll_result') return;

      const waiter = slot.waiter;
      if (!waiter || waiter.jobId !== poll.jobId) return;

      clearTimeout(waiter.timer);
      slot.waiter = null;
      waiter.resolve(poll);
    });

    child.on('error', (error) => {
      this.rejectWaiter(slot, error);
      if (slot.current) {
        this.failCurrent(slot, error.message);
      }
      slot.child = null;
    });

    child.on('exit', (code, signal) => {
      this.rejectWaiter(slot, new Error(`worker 退出：code=${code} signal=${signal ?? 'none'}`));
      if (slot.current) {
        this.failCurrent(slot, `worker 退出：code=${code}`);
      }
      slot.child = null;
    });

    child.unref();
    child.channel?.unref();
    slot.child = child;
    return child;
  }

  private rejectWaiter(slot: Slot, error: Error): void {
    const waiter = slot.waiter;
    if (!waiter) return;
    clearTimeout(waiter.timer);
    slot.waiter = null;
    waiter.reject(error);
  }

  private failCurrent(slot: Slot, message: string): void {
    const job = slot.current;
    if (!job) return;
    slot.current = null;
    slot.waiter = null;
    void slot.handlers?.onError(job.id, message);
  }

  private send(slot: Slot, message: Record<string, unknown>): void {
    const child = this.spawn(slot);
    child.ref();
    child.channel?.ref();
    child.send(message, (error: Error | null) => {
      if (error) this.rejectWaiter(slot, error);
    });
  }

  private startJob(slot: Slot, job: RunningJob, handlers: PoolHandlers): void {
    slot.current = job;
    slot.handlers = handlers;
    slot.waiter = null;
    job.startedAt = Date.now();
    this.send(slot, { type: 'run', job: job.payload });
  }

  private poll(slot: Slot, job: RunningJob): Promise<PollResult> {
    if (!slot.child || slot.child.exitCode !== null || slot.child.signalCode !== null) {
      return Promise.reject(new Error('worker 不可用'));
    }

    return new Promise<PollResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (slot.waiter?.jobId === job.id) {
          slot.waiter = null;
        }
        reject(new Error('轮询 worker 超时'));
      }, pollTimeoutMs());

      slot.waiter = { jobId: job.id, resolve, reject, timer };
      this.send(slot, { type: 'poll', jobId: job.id, cursor: job.cursor });
    });
  }

  private abort(slot: Slot, job: RunningJob): void {
    if (!slot.child || slot.child.exitCode !== null || slot.child.signalCode !== null) return;
    try {
      slot.child.send({ type: 'abort', jobId: job.id });
    } catch {
      // 子进程可能已经退出
    }
  }

  private release(slot: Slot): void {
    slot.current = null;
    slot.waiter = null;
    if (slot.child) {
      slot.child.unref();
      slot.child.channel?.unref();
    }
  }

  async runBatch(
    jobs: PoolJob[],
    handlers: PoolHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    if (jobs.length === 0) return;

    this.ensureSlots();

    const ordered = [...jobs].sort((a, b) => a.ordinal - b.ordinal);
    const queue = ordered.map((job) => ({
      id: job.id,
      ordinal: job.ordinal,
      payload: { ...job.payload, jobId: job.id },
      cursor: 0,
      startedAt: 0,
      emitted: [],
    }));

    const assignQueued = () => {
      for (const slot of this.slots) {
        if (slot.current) continue;
        const next = queue.shift();
        if (!next) return;
        void handlers.onStart?.(ordered.find((job) => job.id === next.id)!);
        this.startJob(slot, next, handlers);
      }
    };

    assignQueued();

    while (queue.length > 0 || this.slots.some((slot) => slot.current)) {
      if (signal?.aborted) {
        for (const slot of this.slots) {
          if (!slot.current) continue;
          const job = slot.current;
          this.abort(slot, job);
          this.release(slot);
          await handlers.onError(job.id, '已停止');
        }
        for (const pending of queue) {
          await handlers.onError(pending.id, '已停止');
        }
        queue.length = 0;
        break;
      }

      const active = this.slots
        .map((slot) => ({ slot, job: slot.current }))
        .filter((item): item is { slot: Slot; job: RunningJob } => item.job !== null)
        .sort((a, b) => a.job.ordinal - b.job.ordinal);

      let progressed = false;

      for (const { slot, job } of active) {
        if (slot.current?.id !== job.id) continue;

        let startedOutput = false;

        // 一旦某个 worker 有输出，就连续问它，直到完成，再问下一个序号
        while (slot.current?.id === job.id) {
          if (signal?.aborted) break;

          if (Date.now() - job.startedAt > jobTimeoutMs()) {
            slot.child?.kill('SIGKILL');
            slot.child = null;
            this.release(slot);
            await handlers.onError(job.id, '模型子进程超时');
            progressed = true;
            assignQueued();
            break;
          }

          let result: PollResult;
          try {
            result = await this.poll(slot, job);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            slot.child?.kill('SIGKILL');
            slot.child = null;
            this.release(slot);
            await handlers.onError(job.id, message);
            progressed = true;
            assignQueued();
            break;
          }

          if (result.jobId !== job.id) break;

          if (result.chunks.length > 0) {
            for (const chunk of result.chunks) {
              await handlers.onDelta(job.id, chunk);
              job.emitted.push(chunk);
            }
            job.cursor = result.cursor;
            startedOutput = true;
            progressed = true;
          }

          if (result.status === 'done') {
            const text = result.text || job.emitted.join('');
            await handlers.onDone(job.id, text);
            this.release(slot);
            assignQueued();
            break;
          }

          if (result.status === 'error') {
            await handlers.onError(job.id, result.error || '模型调用失败');
            this.release(slot);
            assignQueued();
            break;
          }

          if (result.chunks.length === 0) {
            if (startedOutput) {
              // 已开始输出则继续等它完成，不切换 worker
              await sleep(pollIntervalMs());
              continue;
            }
            // 还没开始输出：按序号询问下一个 worker
            break;
          }
        }
      }

      if (!progressed) {
        await sleep(pollIntervalMs());
      }
    }
  }
}

const GLOBAL_KEY = '__chaptermemDiscussionProcessPool';

type PoolGlobal = typeof globalThis & {
  [GLOBAL_KEY]?: DiscussionProcessPool;
};

const poolGlobal = globalThis as PoolGlobal;
if (!poolGlobal[GLOBAL_KEY]) {
  poolGlobal[GLOBAL_KEY] = new DiscussionProcessPool();
}

export const discussionProcessPool = poolGlobal[GLOBAL_KEY]!;
