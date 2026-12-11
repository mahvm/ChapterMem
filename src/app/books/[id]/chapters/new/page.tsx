import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getBookMeta, listChapters } from '@/server/books';
import { NewChapterForm } from './NewChapterForm';

export const instant = false;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const book = await getBookMeta(id);
  return { title: book ? `新建章节 · ${book.name}` : '新建章节' };
}

export default async function NewChapterPage({ params }: Props) {
  await connection();
  const { id } = await params;

  const [book, chapters] = await Promise.all([getBookMeta(id), listChapters(id)]);
  if (!book) notFound();

  const maxIdx = chapters.reduce((max, chapter) => Math.max(max, chapter.idx), 0);
  const maxNumber = chapters.reduce(
    (max, chapter) => (chapter.number !== null ? Math.max(max, chapter.number) : max),
    0,
  );

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
      <nav className="mb-6 flex items-center gap-4 text-sm">
        <Link
          href={`/books/${id}`}
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← {book.name}
        </Link>
      </nav>

      <header className="mb-6 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          新建章节
        </h1>
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
          填写完成后才会写入数据库；位置和编号都可以手填。
        </p>
      </header>

      <NewChapterForm
        bookId={id}
        defaultIdx={maxIdx + 1}
        defaultNumber={maxNumber + 1}
      />
    </main>
  );
}
