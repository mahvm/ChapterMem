import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { formatCount, getBookMeta, listChapters } from '@/server/books';

import { chapterLabel } from '@/server/parse/novel';
import { countPending, getActiveJob } from '@/server/compression-jobs';

export const instant = false;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const book = await getBookMeta(id);
  return { title: book?.name ?? '未找到书籍' };
}

export default async function BookPage({ params }: Props) {
  await connection();
  const { id } = await params;
  const book = await getBookMeta(id);
  if (!book) notFound();

  const [chapters, activeJob, pendingCount] = await Promise.all([
    listChapters(id),
    getActiveJob(id),
    countPending(id),
  ]);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
      <nav className="mb-6 text-sm">
        <Link
          href="/"
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 书库
        </Link>
      </nav>

      <header className="mb-8 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
          {book.name}
        </h1>
        {book.author && (
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{book.author} 著</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-500 dark:text-zinc-400">
          <span>{book.totalChapters} 章</span>
          <span>{formatCount(book.totalChars)}</span>
          {book.totalVolumes > 0 && <span>{book.totalVolumes} 卷</span>}
          {book.warningsCount > 0 && (
            <span className="text-amber-600 dark:text-amber-500">
              {book.warningsCount} 条解析告警
            </span>
          )}
          <Link
            href={`/books/${id}/info`}
            className="text-zinc-500 underline-offset-4 transition-colors hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            解析详情
          </Link>
          <a
            href={`/api/books/${id}/export?type=original`}
            className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            导出原文
          </a>
          <a
            href={`/api/books/${id}/export?type=compressed`}
            className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            导出浓缩版
          </a>
          <Link
            href={`/books/${id}/compress`}
            className="rounded-md bg-sky-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-500"
          >
            压缩工作台
          </Link>
          <Link
            href={`/books/${id}/chapters/new`}
            className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            + 新建章节
          </Link>
        </div>
      </header>

      <section className="mb-8 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">章节压缩</p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              待压缩 {pendingCount} 章
              {activeJob &&
                ` · 正在运行：${activeJob.done}/${activeJob.total}（失败 ${activeJob.failed}）`}
            </p>
          </div>
          <Link
            href={`/books/${id}/compress`}
            className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            打开压缩工作台 →
          </Link>
        </div>
      </section>

      <ol className="grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-3 lg:grid-cols-4">
        {chapters.map((chapter) => (
          <li key={chapter.idx}>
            <Link href={`/books/${id}/chapters/${chapter.idx}`} className="list-link">
              <span className="list-num">
                {chapterLabel(chapter.kind, chapter.number)}
              </span>
              <span className="list-name">{chapter.title || '（无题）'}</span>
              <span className="list-chars">{chapter.chars}</span>
            </Link>
          </li>
        ))}
      </ol>
    </main>
  );
}
