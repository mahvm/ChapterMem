import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { formatCount, getBookMeta, getChapter, listChapters } from '@/server/books';
import { removeChapter, shiftChapter } from '@/server/chapter-actions';
import { formatChapterTitle } from '@/server/parse/chapter-title';
import { ChapterEditForm } from './ChapterEditForm';

export const instant = false;

type Props = { params: Promise<{ id: string; index: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, index } = await params;
  const chapter = await getChapter(id, Number(index));
  return {
    title: chapter ? `编辑 ${formatChapterTitle(chapter.title, Number(index), chapter.kind)}` : '未找到章节',
  };
}

const ghostButton =
  'rounded-md border border-zinc-200 px-4 py-2 text-sm text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900';

export default async function ChapterEditPage({ params }: Props) {
  await connection();
  const { id, index } = await params;
  const current = Number(index);

  if (!Number.isInteger(current) || current < 1) notFound();

  const [book, chapter, chapters] = await Promise.all([
    getBookMeta(id),
    getChapter(id, current),
    listChapters(id),
  ]);
  if (!book || !chapter) notFound();

  const base = `/books/${id}`;
  const isFirst = current <= 1;
  const isLast = current >= chapters.length;

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
      <nav className="mb-6 flex items-center gap-4 text-sm">
        <Link
          href={`${base}/chapters/${current}`}
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回本章
        </Link>
        <Link
          href={base}
          className="text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
        >
          {book.name}
        </Link>
      </nav>

      <header className="mb-6 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          编辑章节
        </h1>
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
          第 {current} / {chapters.length} 章 · {formatCount(chapter.chars)}
        </p>
      </header>

      <ChapterEditForm
        bookId={id}
        idx={current}
        title={chapter.title}
        kind={chapter.kind}
        body={chapter.body}
      />

      <section className="mt-10 border-t border-zinc-200 pt-6 dark:border-zinc-800">
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">调整顺序</h2>
        <div className="flex flex-wrap items-center gap-3">
          <form action={shiftChapter}>
            <input type="hidden" name="bookId" value={id} />
            <input type="hidden" name="idx" value={current} />
            <input type="hidden" name="dir" value="-1" />
            <button type="submit" disabled={isFirst} className={ghostButton}>
              ↑ 上移
            </button>
          </form>
          <form action={shiftChapter}>
            <input type="hidden" name="bookId" value={id} />
            <input type="hidden" name="idx" value={current} />
            <input type="hidden" name="dir" value="1" />
            <button type="submit" disabled={isLast} className={ghostButton}>
              ↓ 下移
            </button>
          </form>
          <span className="text-xs text-zinc-400 dark:text-zinc-500">
            与相邻章节交换位置，其他章节序号不变
          </span>
        </div>
      </section>

      <section className="mt-8 border-t border-zinc-200 pt-6 dark:border-zinc-800">
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">删除</h2>
        <form action={removeChapter} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="bookId" value={id} />
          <input type="hidden" name="idx" value={current} />
          <button
            type="submit"
            className="rounded-md border border-red-200 px-4 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
          >
            删除本章
          </button>
          <span className="text-xs text-zinc-400 dark:text-zinc-500">
            删除后，本书后续章节序号自动前移
          </span>
        </form>
      </section>
    </main>
  );
}
