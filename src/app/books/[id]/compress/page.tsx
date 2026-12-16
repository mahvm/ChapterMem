import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import {
  formatCount,
  getBookMeta,
  listChapters,
  listCompressionChapterStatus,
} from '@/server/books';
import { listAgents } from '@/server/discussions';
import {
  countPending,
  getActiveJob,
  getLatestJob,
  listErrors,
} from '@/server/compression-jobs';
import { chapterLabel } from '@/server/parse/novel';
import { BatchCompress } from '../BatchCompress';

export const instant = false;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const book = await getBookMeta(id);
  return { title: book ? `压缩工作台 · ${book.name}` : '未找到书籍' };
}

export default async function CompressionWorkspacePage({ params }: Props) {
  await connection();
  const { id } = await params;
  const book = await getBookMeta(id);
  if (!book) notFound();

  const [chapters, status, agents, activeJob, latestJob, pendingCount] = await Promise.all([
    listChapters(id),
    listCompressionChapterStatus(id),
    listAgents(),
    getActiveJob(id),
    getLatestJob(id),
    countPending(id),
  ]);

  const job = activeJob ?? latestJob;
  const errors = job ? await listErrors(job.id) : [];
  const compressedSet = new Set(status.filter((item) => item.compressed).map((item) => item.idx));
  const failedSet = new Set(errors.filter((item) => item.status === 'open').map((item) => item.idx));
  const completedCount = compressedSet.size;
  const progress = chapters.length > 0 ? Math.round((completedCount / chapters.length) * 100) : 0;

  const jobView = job
    ? {
        id: job.id,
        status: job.status,
        total: job.total,
        done: job.done,
        failed: job.failed,
        currentIdx: job.currentIdx,
        concurrency: job.concurrency,
        agentIds: job.agentIds,
        activeIdxs: job.activeIdxs,
      }
    : null;

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
      <nav className="mb-6 text-sm">
        <Link
          href={`/books/${id}`}
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回《{book.name}》
        </Link>
      </nav>

      <header className="mb-8 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
              压缩工作台
            </h1>
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
              《{book.name}》 · {book.totalChapters} 章 · {formatCount(book.totalChars)}
            </p>
          </div>

          <div className="min-w-[220px] rounded-xl border border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>全书浓缩进度</span>
              <span>{progress}%</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-sky-600"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-zinc-400 dark:text-zinc-500">
              已浓缩 {completedCount} / {chapters.length} 章 · 待压缩 {pendingCount} 章
            </p>
          </div>
        </div>
      </header>

      <section className="mb-8">
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">压缩配置</h2>
        <BatchCompress
          bookId={id}
          initialJob={jobView}
          pendingCount={pendingCount}
          errors={errors}
          agents={agents.map((agent) => ({
            id: agent.id,
            name: agent.name,
            model: agent.model,
            thinking: agent.thinking,
            maxOutputTokens: agent.maxOutputTokens,
          }))}
        />
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">章节状态</h2>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {chapters.map((chapter) => {
            const compressed = compressedSet.has(chapter.idx);
            const failed = failedSet.has(chapter.idx);
            const active = job?.activeIdxs.includes(chapter.idx);

            return (
              <Link
                key={chapter.idx}
                href={`/books/${id}/chapters/${chapter.idx}`}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                  active
                    ? 'border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/30'
                    : failed
                      ? 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30'
                      : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                }`}
              >
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    active
                      ? 'bg-sky-500'
                      : failed
                        ? 'bg-red-500'
                        : compressed
                          ? 'bg-emerald-500'
                          : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                />
                <span className="shrink-0 text-zinc-400 dark:text-zinc-500">
                  {chapterLabel(chapter.kind, chapter.number)}
                </span>
                <span className="min-w-0 flex-1 truncate text-zinc-700 dark:text-zinc-200">
                  {chapter.title || '（无题）'}
                </span>
                <span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500">
                  {active ? '处理中' : failed ? '失败' : compressed ? '已浓缩' : '待压缩'}
                </span>
              </Link>
            );
          })}
        </div>
      </section>
    </main>
  );
}
