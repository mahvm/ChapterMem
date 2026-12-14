import Link from 'next/link';
import { connection } from 'next/server';
import { formatCount, listBooks } from '@/server/books';
import { UploadForm } from './upload-form';

export const instant = false;

export default async function Home() {
  await connection();
  const books = await listBooks();

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8">
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">
          墨戏 · Inkplay
        </p>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
            书库
          </h1>
          <div className="flex items-center gap-4 text-sm">
            <Link
              href="/chat"
              className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              AI 对话
            </Link>
            <Link
              href="/discussions"
              className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              剧情讨论
            </Link>
            <Link
              href="/settings/ai"
              className="text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
            >
              设置
            </Link>
          </div>
        </div>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          上传一本 TXT，自动切分成章节。
        </p>
      </header>

      <section className="mb-10 rounded-lg border border-zinc-200 p-4 sm:p-5 dark:border-zinc-800">
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          添加小说
        </h2>
        <UploadForm />
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          已有小说 <span className="text-zinc-400">{books.length}</span>
        </h2>

        {books.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 px-4 py-10 text-center text-sm text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
            还没有书，先上传一个 TXT 试试
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {books.map((book) => (
              <li
                key={book.id}
                className="flex flex-col rounded-lg border border-zinc-200 transition-colors hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
              >
                <Link
                  href={`/books/${book.id}`}
                  className="flex flex-1 flex-col gap-2 p-4 hover:bg-zinc-50 dark:hover:bg-zinc-900"
                >
                  <span className="line-clamp-2 text-base font-medium text-zinc-900 dark:text-zinc-100">
                    {book.name}
                  </span>
                  {book.author && (
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      {book.author}
                    </span>
                  )}
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {book.totalChapters} 章 · {formatCount(book.totalChars)}
                    {book.totalVolumes > 0 && ` · ${book.totalVolumes} 卷`}
                  </span>
                </Link>
                <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-2 text-xs dark:border-zinc-800">
                  <span
                    className={
                      book.warningsCount > 0
                        ? 'text-amber-600 dark:text-amber-500'
                        : 'text-zinc-400 dark:text-zinc-500'
                    }
                  >
                    {book.warningsCount > 0
                      ? `${book.warningsCount} 条解析告警`
                      : '解析无告警'}
                  </span>
                  <Link
                    href={`/books/${book.id}/info`}
                    className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    详情 →
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
