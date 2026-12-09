import Link from 'next/link';
import { formatCount, getNovelData } from '@/server/novels';

// 数据在请求时读取，允许路由阻塞渲染（Next 16 cacheComponents 的退出开关）
export const instant = false;

export default async function Home() {
  const data = await getNovelData();

  if (!data) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-3 px-6 py-24 text-center">
        <h1 className="text-xl font-semibold">还没有可展示的书</h1>
        <p className="text-sm leading-7 text-zinc-500">
          先运行
          <code className="mx-1 rounded bg-black/[.06] px-1.5 py-0.5 font-mono text-[0.9em] dark:bg-white/[.08]">
            node scripts/parse-novel.mjs storage/书名.txt
          </code>
          生成章节数据
        </p>
      </main>
    );
  }

  const { novel, chapters } = data;

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">
          ChapterMem
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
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

      <ol className="grid grid-cols-2 gap-x-3 gap-y-0.5 sm:grid-cols-3 lg:grid-cols-4">
        {chapters.map((chapter) => (
          <li key={chapter.index}>
            <Link
              href={`/chapters/${chapter.index}`}
              className="group flex items-baseline gap-2 rounded-md px-2 py-2 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900"
            >
              <span className="w-[5.5rem] shrink-0 text-xs tabular-nums text-zinc-400 group-hover:text-zinc-500 dark:text-zinc-500 dark:group-hover:text-zinc-400">
                {chapter.label}
              </span>
              <span className="truncate text-sm text-zinc-700 dark:text-zinc-300">
                {chapter.title || '（无题）'}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </main>
  );
}
