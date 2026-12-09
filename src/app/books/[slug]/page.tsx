import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatCount, getBook } from '@/server/books';

export const instant = false;

type Props = { params: Promise<{ slug: string }> };

async function resolveBook(slug: string) {
  return (await getBook(slug)) ?? (await getBook(decodeURIComponent(slug)));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const book = await resolveBook(slug);
  return { title: book?.novel.name ?? '未找到书籍' };
}

export default async function BookPage({ params }: Props) {
  const { slug } = await params;
  const book = await resolveBook(slug);
  if (!book) notFound();

  const { novel, chapters } = book;
  const href = `/books/${encodeURIComponent(slug)}`;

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
          {novel.name}
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-500 dark:text-zinc-400">
          <span>{novel.totalChapters} 章</span>
          <span>{formatCount(novel.totalChars)}</span>
          {novel.volume !== null && <span>第 {novel.volume} 卷</span>}
          {novel.warningsCount > 0 && (
            <span className="text-amber-600 dark:text-amber-500">
              {novel.warningsCount} 条解析告警
            </span>
          )}
        </div>
      </header>

      <ol className="grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-3 lg:grid-cols-4">
        {chapters.map((chapter) => (
          <li key={chapter.index}>
            <Link href={`${href}/chapters/${chapter.index}`} className="list-link">
              <span className="list-num">{chapter.label}</span>
              <span className="list-name">{chapter.title || '（无题）'}</span>
              <span className="list-chars">{chapter.chars}</span>
            </Link>
          </li>
        ))}
      </ol>
    </main>
  );
}
