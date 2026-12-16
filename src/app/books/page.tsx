import Link from 'next/link';
import { connection } from 'next/server';
import { formatCount, listBooks } from '@/server/books';
import { BookCover, WorkspaceShell } from '../workspace-shell';

export const instant = false;

export default async function WorksPage() {
  await connection();
  const books = (await listBooks()).filter((book) => book.bookType === 'work');
  const totalChars = books.reduce((sum, book) => sum + book.totalChars, 0);

  return (
    <WorkspaceShell active="works">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="home-serif text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
            我的作品
          </h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            从零新建的小说 · 共 {books.length} 部 · {formatCount(totalChars)}
          </p>
        </div>
        <Link href="/books/new" className="home-top-link">
          + 新建作品
        </Link>
      </div>

      {books.length === 0 ? (
        <section className="home-card px-4 py-16 text-center">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">还没有新建的小说。</p>
          <p className="mt-2 text-xs text-zinc-400">新建作品会自动创建第一卷和第一章。</p>
          <Link href="/books/new" className="home-top-link mt-4 inline-block">
            创建第一部作品
          </Link>
        </section>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {books.map((book) => (
            <li
              key={book.id}
              className="home-card flex gap-3 p-3 transition-colors hover:border-zinc-300 dark:hover:border-zinc-700"
            >
              <BookCover title={book.name} />
              <div className="flex min-w-0 flex-1 flex-col">
                <Link
                  href={`/books/${book.id}`}
                  className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100"
                >
                  {book.name}
                </Link>
                <p className="mt-1 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                  {book.author || '未署名作者'}
                </p>
                <p className="mt-2 text-[11px] text-zinc-400 dark:text-zinc-500">
                  {book.totalChapters} 章 · {formatCount(book.totalChars)}
                  {book.totalVolumes > 0 && ` · ${book.totalVolumes} 卷`}
                </p>
                <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-[11px]">
                  <Link
                    href={`/books/${book.id}/chapters/1`}
                    className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    继续写作
                  </Link>
                  <Link
                    href={`/books/${book.id}/info`}
                    className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    作品信息
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </WorkspaceShell>
  );
}
