import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatCount, getChapter, getNovelData } from '@/server/novels';

// 章节内容在请求时读取，允许该路由阻塞渲染
export const instant = false;

type Props = { params: Promise<{ index: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { index } = await params;
  const chapter = await getChapter(Number(index));
  if (!chapter) return { title: '未找到章节' };
  return { title: `${chapter.label} ${chapter.title}`.trim() };
}

export default async function ChapterPage({ params }: Props) {
  const { index } = await params;
  const current = Number(index);

  if (!Number.isInteger(current) || current < 1) notFound();

  const [chapter, data] = await Promise.all([getChapter(current), getNovelData()]);
  if (!chapter || !data) notFound();

  const paragraphs = chapter.body.split('\n').filter((line) => line.trim() !== '');
  const total = data.chapters.length;
  const prev = current > 1 ? current - 1 : null;
  const next = current < total ? current + 1 : null;

  return (
    <div className="mx-auto w-full max-w-3xl flex-1 px-5 py-8 sm:px-8 sm:py-12">
      <nav className="mb-8 flex items-center justify-between text-sm">
        <Link
          href="/"
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← {data.novel.name}
        </Link>
        <span className="tabular-nums text-zinc-400 dark:text-zinc-500">
          {current} / {total}
        </span>
      </nav>

      <header className="mb-8 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
          <span className="mr-2 text-zinc-400 dark:text-zinc-500">{chapter.label}</span>
          {chapter.title}
        </h1>
        <p className="mt-3 text-xs text-zinc-400 dark:text-zinc-500">
          {formatCount(chapter.chars)}
          {chapter.kind === 'extra' && <span className="ml-3 text-amber-600">番外</span>}
        </p>
      </header>

      <article className="text-[17px] leading-8 text-zinc-800 dark:text-zinc-200">
        {paragraphs.map((paragraph, i) => (
          <p key={i} className="mb-4 indent-8">
            {paragraph}
          </p>
        ))}
      </article>

      <nav className="mt-12 flex items-center justify-between gap-4 border-t border-zinc-200 pt-6 text-sm dark:border-zinc-800">
        {prev ? (
          <Link
            href={`/chapters/${prev}`}
            className="rounded-md border border-zinc-200 px-4 py-2 text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            ← 上一章
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={`/chapters/${next}`}
            className="rounded-md border border-zinc-200 px-4 py-2 text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            下一章 →
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </div>
  );
}
