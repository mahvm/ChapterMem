'use server';

import { revalidatePath } from 'next/cache';
import {
  createJob,
  getActiveJob,
  requestStop,
  runJob,
} from './compression-jobs.ts';

/** 一键逐章压缩整本书 */
export async function startBookCompression(formData: FormData): Promise<void> {
  const bookId = String(formData.get('bookId') ?? '').trim();
  const recompress = formData.get('recompress') === 'on';
  const agentIds = formData
    .getAll('agentIds')
    .map((value) => String(value).trim())
    .filter(Boolean);
  if (!bookId || agentIds.length === 0) return;

  const active = await getActiveJob(bookId);
  if (active) {
    // 已有任务在跑，确保执行循环还活着
    runJob(active.id, recompress);
    return;
  }

  const requestedConcurrency = Number(formData.get('concurrency') ?? 1);
  const concurrency = Number.isFinite(requestedConcurrency)
    ? Math.max(1, Math.min(agentIds.length, Math.floor(requestedConcurrency)))
    : 1;

  const job = await createJob(bookId, { recompress, concurrency, agentIds });
  runJob(job.id, recompress);

  revalidatePath(`/books/${bookId}`);
}

/** 请求停止：处理完当前章后退出 */
export async function stopBookCompression(formData: FormData): Promise<void> {
  const id = String(formData.get('jobId') ?? '').trim();
  const bookId = String(formData.get('bookId') ?? '').trim();
  if (!id) return;

  await requestStop(id);
  if (bookId) revalidatePath(`/books/${bookId}`);
}
