/**
 * 通用并发 worker 池。
 * 每个任务自带独立 context，worker 之间互不共享状态，适合：
 * - 分批压缩章节
 * - 多角色各自带知识上下文并行生成，再汇总讨论
 */
export interface WorkerTask<T> {
  id: string;
  context: T;
}

export interface WorkerPoolOptions<T, R> {
  tasks: WorkerTask<T>[];
  concurrency: number;
  /** 单个任务的执行体；signal 可用于中止正在进行的请求 */
  run: (task: WorkerTask<T>, signal: AbortSignal) => Promise<R>;
  /** 返回 true 时不再领取新任务；已在运行的任务会继续完成 */
  shouldStop?: () => boolean;
  onTaskStart?: (task: WorkerTask<T>) => void | Promise<void>;
  onTaskSuccess?: (task: WorkerTask<T>, result: R) => void | Promise<void>;
  onTaskError?: (task: WorkerTask<T>, error: unknown) => void | Promise<void>;
}

export interface WorkerPoolResult<R> {
  completed: number;
  failed: number;
  stopped: boolean;
  results: { id: string; result?: R; error?: string }[];
}

const MAX_CONCURRENCY = 16;

export async function runWorkerPool<T, R>(
  options: WorkerPoolOptions<T, R>,
): Promise<WorkerPoolResult<R>> {
  const concurrency = Math.max(
    1,
    Math.min(MAX_CONCURRENCY, Math.floor(options.concurrency) || 1),
  );

  const queue = [...options.tasks];
  const results: WorkerPoolResult<R>['results'] = [];
  let completed = 0;
  let failed = 0;

  const controller = new AbortController();

  const worker = async (): Promise<void> => {
    while (true) {
      if (options.shouldStop?.()) return;

      const task = queue.shift();
      if (!task) return;

      try {
        await options.onTaskStart?.(task);

        const result = await options.run(task, controller.signal);
        await options.onTaskSuccess?.(task, result);

        completed += 1;
        results.push({ id: task.id, result });
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        results.push({ id: task.id, error: message });

        try {
          await options.onTaskError?.(task, error);
        } catch {
          // 错误处理失败不能拖垮整个任务池
        }
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  return {
    completed,
    failed,
    stopped: Boolean(options.shouldStop?.()),
    results,
  };
}
