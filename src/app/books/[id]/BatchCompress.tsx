'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  startBookCompression,
  stopBookCompression,
} from '@/server/compression-job-actions';

export type JobView = {
  id: string;
  status: 'running' | 'stopping' | 'stopped' | 'done';
  total: number;
  done: number;
  failed: number;
  currentIdx: number | null;
} | null;

export function BatchCompress({
  bookId,
  initialJob,
  pendingCount,
}: {
  bookId: string;
  initialJob: JobView;
  pendingCount: number;
}) {
  const [job, setJob] = useState<JobView>(initialJob);
  const router = useRouter();

  const active = job?.status === 'running' || job?.status === 'stopping';
  const jobId = job?.id;

  useEffect(() => {
    if (!active || !jobId) return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/compression-jobs/${jobId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const next = (await res.json()) as NonNullable<JobView>;
        setJob(next);
        if (next.status !== 'running' && next.status !== 'stopping') {
          router.refresh();
        }
      } catch {
        // 网络抖动忽略，下次轮询继续
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [active, jobId, router]);

  if (active && job) {
    const percent = job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;

    return (
      <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-zinc-700 dark:text-zinc-300">
            压缩中 {job.done}/{job.total}
            {job.failed > 0 && (
              <span className="ml-2 text-red-600 dark:text-red-400">失败 {job.failed}</span>
            )}
            {job.currentIdx !== null && (
              <span className="ml-2 text-xs text-zinc-400 dark:text-zinc-500">
                正在处理第 {job.currentIdx} 章
              </span>
            )}
          </span>

          <form action={stopBookCompression}>
            <input type="hidden" name="jobId" value={job.id} />
            <input type="hidden" name="bookId" value={bookId} />
            <button
              type="submit"
              disabled={job.status === 'stopping'}
              className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:border-red-200 hover:text-red-600 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-red-900 dark:hover:text-red-400"
            >
              {job.status === 'stopping' ? '停止中…' : '停止'}
            </button>
          </form>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div
            className="h-full rounded-full bg-zinc-900 transition-all dark:bg-zinc-100"
            style={{ width: `${percent}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
          {percent}% · 完成后自动刷新
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <form action={startBookCompression} className="flex items-center gap-3">
          <input type="hidden" name="bookId" value={bookId} />
          <button
            type="submit"
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            逐章压缩整本
          </button>
          <label className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            <input type="checkbox" name="recompress" className="size-3.5" />
            全部重压（否则跳过已压缩的 {pendingCount} 章中的已完成部分）
          </label>
        </form>
      </div>

      <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
        待压缩 {pendingCount} 章，按顺序逐章进行，可随时停止。
        {job &&
          (job.status === 'done' || job.status === 'stopped') &&
          ` 上次：完成 ${job.done} 章，失败 ${job.failed} 章${job.status === 'stopped' ? '（已停止）' : ''}。`}
      </p>
    </div>
  );
}
