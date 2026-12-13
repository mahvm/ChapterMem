import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { DiscussionWorkerJob } from './discussion-worker.ts';

type WorkerMessage =
  | { type: 'delta'; jobId: string; text: string }
  | {
      type: 'done';
      jobId: string;
      text: string;
      usage?: { promptTokens?: number; completionTokens?: number };
    }
  | { type: 'error'; jobId: string; message: string };

interface PendingJob {
  id: string;
  payload: DiscussionWorkerJob;
  onDelta: (text: string) => void;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  slot: Slot | null;
  timer: NodeJS.Timeout | null;
  settled: boolean;
  onAbort: (() => void) | null;
  signal: AbortSignal | undefined;
}

interface Slot {
  index: number;
  child: ChildProcess | null;
  job: PendingJob | null;
}

const WORKER_PATH =
  process.env.DISCUSSION_WORKER_PATH ?? path.join(process.cwd(), 'src/server/discussion-worker.ts');

function poolSize(): number {
  const value = Number(process.env.DISCUSSION_WORKER_POOL_SIZE ?? 4);
  if (!Number.isFinite(value)) return 4;
  return Math.max(1, Math.min(16, Math.floor(value)));
}

function timeoutMs(): number {
  const value = Number(process.env.DISCUSSION_WORKER_TIMEOUT_MS ?? 120000);
  if (!Number.isFinite(value)) return 120000;
  return Math.max(1000, Math.floor(value));
}

class DiscussionProcessPool {
  private slots: Slot[] = [];
  private queue: PendingJob[] = [];

  private ensureSlots(): void {
    if (this.slots.length > 0) return;
    this.slots = Array.from({ length: poolSize() }, (_, index) => ({
      index,
      child: null,
      job: null,
    }));
  }

  private spawn(slot: Slot): ChildProcess {
    if (slot.child) return slot.child;

    const child = spawn(process.execPath, [WORKER_PATH], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });

    child.on('message', (message: unknown) => {
      this.handleMessage(slot, message as WorkerMessage);
    });

    child.on('error', (error) => {
      if (slot.job) this.failJob(slot, error);
      slot.child = null;
      this.pump();
    });

    // 常驻 worker 不应该阻止主进程自然退出；
    // IPC 通道本身也是句柄，需要一起 unref。
    child.unref();
    child.channel?.unref();

    child.on('exit', (code, signal) => {
      if (slot.job) {
        this.failJob(
          slot,
          new Error(`worker 进程退出：code=${code} signal=${signal ?? 'none'}`),
        );
      }
      slot.child = null;
      this.pump();
    });

    slot.child = child;
    return child;
  }

  private handleMessage(slot: Slot, message: WorkerMessage): void {
    const job = slot.job;
    if (!job || !message || message.jobId !== job.id) return;

    if (message.type === 'delta') {
      job.onDelta(message.text);
      return;
    }

    if (message.type === 'done') {
      this.finishJob(slot, message.text);
      return;
    }

    if (message.type === 'error') {
      this.failJob(slot, new Error(message.message));
    }
  }

  private clearJob(slot: Slot): PendingJob | null {
    const job = slot.job;
    if (!job) return null;

    if (job.timer) clearTimeout(job.timer);
    if (job.onAbort && job.signal) {
      job.signal.removeEventListener('abort', job.onAbort);
    }

    job.slot = null;
    job.timer = null;
    job.onAbort = null;
    slot.job = null;

    if (slot.child) {
      slot.child.unref();
      slot.child.channel?.unref();
    }

    return job;
  }

  private finishJob(slot: Slot, text: string): void {
    const job = this.clearJob(slot);
    if (!job || job.settled) return;
    job.settled = true;
    job.resolve(text);
    this.pump();
  }

  private failJob(slot: Slot, error: Error): void {
    const job = this.clearJob(slot);
    if (!job || job.settled) return;
    job.settled = true;
    job.reject(error);
    this.pump();
  }

  private killSlot(slot: Slot): void {
    if (!slot.child) return;
    const child = slot.child;
    slot.child = null;
    child.kill('SIGKILL');
  }

  private assign(slot: Slot, job: PendingJob): void {
    const child = this.spawn(slot);
    slot.job = job;
    job.slot = slot;

    // 有任务时重新占用事件循环，防止脚本提前退出
    child.ref();
    child.channel?.ref();

    job.timer = setTimeout(() => {
      if (job.settled) return;
      this.killSlot(slot);
      this.failJob(slot, new Error('模型子进程超时'));
    }, timeoutMs());

    if (job.signal) {
      if (job.signal.aborted) {
        this.killSlot(slot);
        this.failJob(slot, new Error('已中止'));
        return;
      }

      job.onAbort = () => {
        this.killSlot(slot);
        this.failJob(slot, new Error('已中止'));
      };
      job.signal.addEventListener('abort', job.onAbort, { once: true });
    }

    child.send(
      { type: 'run', job: job.payload },
      (error) => {
        if (error && !job.settled) {
          this.killSlot(slot);
          this.failJob(slot, error);
        }
      },
    );
  }

  private pump(): void {
    this.ensureSlots();

    for (const slot of this.slots) {
      if (slot.job) continue;
      const job = this.queue.shift();
      if (!job) return;
      this.assign(slot, job);
    }
  }

  run(
    payload: Omit<DiscussionWorkerJob, 'jobId'>,
    options: {
      signal?: AbortSignal;
      onDelta?: (text: string) => void;
    } = {},
  ): Promise<string> {
    const id = randomBytes(6).toString('hex');

    return new Promise<string>((resolve, reject) => {
      const job: PendingJob = {
        id,
        payload: { ...payload, jobId: id },
        onDelta: options.onDelta ?? (() => {}),
        resolve,
        reject,
        slot: null,
        timer: null,
        settled: false,
        onAbort: null,
        signal: options.signal,
      };

      this.queue.push(job);
      this.pump();
    });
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
