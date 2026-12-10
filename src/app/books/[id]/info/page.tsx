import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { refreshWarnings } from '@/server/book-actions';
import { formatCount, getBookMeta, getBookWarnings } from '@/server/books';
import { BookEditForm } from './BookEditForm';
import { DeleteBookButton } from './DeleteBookButton';

export const instant = false;

type Props = { params: Promise<{ id: string }> };

const KIND_LABEL: Record<string, string> = {
  'number-gap': '编号断档',
  'period-ending': '句号挡下',
  'zero-number': '编号为零',
};

const KIND_HINT: Record<string, string> = {
  'number-gap': '章节编号与上一章不连续，可能是缺章、重号或原文件顺序错乱',
  'period-ending': '以句号结尾的行更像正文，未当作章节标题',
  'zero-number': '解析出的编号为 0，多半不是真实的章节标题',
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const book = await getBookMeta(id);
  return { title: book ? `${book.name} · 解析详情` : '未找到书籍' };
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

export default async function BookInfoPage({ params }: Props) {
  await connection();
  const { id } = await params;

  const [book, warnings] = await Promise.all([getBookMeta(id), getBookWarnings(id)]);
  if (!book) notFound();

  const kinds = warnings.reduce<Record<string, number>>((acc, w) => {
    acc[w.kind] = (acc[w.kind] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
      <nav className="mb-6 flex items-center gap-4 text-sm">
        <Link
          href={`/books/${id}`}
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回目录
        </Link>
        <Link
          href="/"
          className="text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
        >
          书库
        </Link>
      </nav>

      <header className="mb-8 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
          {book.name}
        </h1>
        {book.author && (
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{book.author} 著</p>
        )}
      </header>

      <section className="mb-10">
        <details className="rounded-lg border border-zinc-200 dark:border-zinc-800">
          <summary className="cursor-pointer select-none px-4 py-3 text-sm text-zinc-600 dark:text-zinc-300">
            编辑书籍信息
          </summary>
          <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
            <BookEditForm id={id} name={book.name} author={book.author} volumes={book.volumes} />
          </div>
        </details>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">基本信息</h2>
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-zinc-200 bg-zinc-200 text-sm sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-800">
          {[
            ['章节数', `${book.totalChapters} 章`],
            ['总字数', formatCount(book.totalChars)],
            ['总卷数', book.totalVolumes > 0 ? `${book.totalVolumes} 卷` : '未分卷'],
            ['书名来源', book.nameSource === 'text' ? '取自正文首行' : '取自文件名'],
            ['来源文件', book.sourceFile],
            ['入库时间', formatTime(book.createdAt)],
          ].map(([label, value]) => (
            <div
              key={label}
              className="flex items-baseline justify-between gap-4 bg-white px-4 py-3 dark:bg-zinc-950"
            >
              <dt className="shrink-0 text-zinc-500 dark:text-zinc-400">{label}</dt>
              <dd className="truncate text-right text-zinc-900 dark:text-zinc-100">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {book.volumes.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            卷（{book.volumes.length}）
          </h2>
          <ol className="flex flex-wrap gap-2 text-sm">
            {book.volumes.map((name, i) => (
              <li
                key={i}
                className="rounded-md border border-zinc-200 px-3 py-1.5 text-zinc-600 dark:border-zinc-800 dark:text-zinc-300"
              >
                {name}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            解析告警（{warnings.length}）
          </h2>
          <form action={refreshWarnings}>
            <input type="hidden" name="id" value={id} />
            <button
              type="submit"
              className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              重新检查
            </button>
          </form>
        </div>

        {Object.keys(kinds).length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {Object.entries(kinds).map(([kind, count]) => (
              <span
                key={kind}
                className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-400"
              >
                {KIND_LABEL[kind] ?? kind} {count}
              </span>
            ))}
          </div>
        )}

        {warnings.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 px-4 py-10 text-center text-sm text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
            没有告警，解析结果与规则完全吻合
          </p>
        ) : (
          <>
            <p className="mb-3 text-xs leading-6 text-zinc-400 dark:text-zinc-500">
              {Object.keys(kinds)
                .map((k) => `${KIND_LABEL[k] ?? k}：${KIND_HINT[k] ?? ''}`)
                .join('；')}
            </p>
            <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-zinc-50 text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                  <tr>
                    <th className="px-3 py-2 font-medium">#</th>
                    <th className="px-3 py-2 font-medium">位置</th>
                    <th className="px-3 py-2 font-medium">类型</th>
                    <th className="px-3 py-2 font-medium">解析编号</th>
                    <th className="px-3 py-2 font-medium">期望编号</th>
                    <th className="px-3 py-2 font-medium">原文</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {warnings.map((w, i) => (
                    <tr key={`${w.line}-${i}`} className="dark:bg-zinc-950">
                      <td className="px-3 py-2 tabular-nums text-zinc-400">{i + 1}</td>
                      <td className="px-3 py-2 tabular-nums text-zinc-500">{w.line}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-amber-600 dark:text-amber-500">
                        {KIND_LABEL[w.kind] ?? w.kind}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-zinc-700 dark:text-zinc-300">
                        {w.actual}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-zinc-500">
                        {w.expected ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">{w.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="mt-12 border-t border-zinc-200 pt-6 dark:border-zinc-800">
        <h2 className="mb-3 text-sm font-medium text-red-600 dark:text-red-400">危险操作</h2>
        <DeleteBookButton bookId={id} bookName={book.name} />
      </section>
    </main>
  );
}
