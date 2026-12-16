import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { formatCount, getBookMeta, getChapter, listChapters } from '@/server/books';
import { getCompression } from '@/server/compression';
import { listAgents } from '@/server/discussions';
import { CompressPanel } from './CompressPanel';
import { chapterLabel } from '@/server/parse/novel';
import { ChapterTocScroller } from './ChapterTocScroller';
import { ChapterTextView } from './ChapterTextView';
import { TocToggle } from './TocToggle';

export const instant = false;

type Props = { params: Promise<{ id: string; index: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, index } = await params;
  const chapter = await getChapter(id, Number(index));
  if (!chapter) return { title: '未找到章节' };
  return { title: `${chapterLabel(chapter.kind, chapter.number)} ${chapter.title}`.trim() };
}

export default async function ChapterPage({ params }: Props) {
  await connection();
  const { id, index } = await params;
  const current = Number(index);
  if (!Number.isInteger(current) || current < 1) notFound();

  const [book, chapters, chapter, compression, agents] = await Promise.all([
    getBookMeta(id),
    listChapters(id),
    getChapter(id, current),
    getCompression(id, current),
    listAgents(),
  ]);
  if (!book || !chapter) notFound();

  const paragraphs = chapter.body.split('\n').filter((line) => line.trim() !== '');
  const total = chapters.length;
  const position = chapters.findIndex((c) => c.idx === current);
  const prev = position > 0 ? chapters[position - 1].idx : null;
  const next = position >= 0 && position < total - 1 ? chapters[position + 1].idx : null;
  const base = `/books/${id}`;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1">
      <aside className="toc-aside sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-zinc-200 lg:flex dark:border-zinc-800">
        <div className="toc-head border-b border-zinc-200 px-4 py-5 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={base}
              className="toc-collapsible text-xs text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              ← 返回目录
            </Link>
            <TocToggle />
          </div>
          <p className="toc-collapsible mt-3 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
            {book.name}
          </p>
          {book.author && (
            <p className="toc-collapsible mt-1 truncate text-xs text-zinc-400 dark:text-zinc-500">
              {book.author}
            </p>
          )}
          <p className="toc-collapsible mt-1 text-xs text-zinc-400 dark:text-zinc-500">
            {total} 章
          </p>
        </div>

        <nav
          data-toc-scroll
          className="toc-collapsible flex-1 overflow-y-auto px-2 py-3 text-sm"
        >
          <ul>
            {chapters.map((item) => {
              const active = item.idx === current;
              return (
                <li key={item.idx} id={`toc-${item.idx}`}>
                  <Link
                    href={`${base}/chapters/${item.idx}`}
                    aria-current={active ? 'page' : undefined}
                    className="toc-link"
                  >
                    <span className="toc-num">
                      {chapterLabel(item.kind, item.number)}
                    </span>
                    <span className="toc-name">{item.title || '（无题）'}</span>
                    <span className="toc-chars">{item.chars}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <ChapterTocScroller activeId={`toc-${current}`} />
      </aside>

      <main className="min-w-0 flex-1 px-5 py-8 sm:px-8 sm:py-12">
        <nav className="mb-8 flex items-center justify-between text-sm lg:hidden">
          <Link
            href={base}
            className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            ← {book.name}
          </Link>
          <span className="tabular-nums text-zinc-400 dark:text-zinc-500">
            {current} / {total}
          </span>
        </nav>

        <header className="mb-8 border-b border-zinc-200 pb-6 dark:border-zinc-800">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-50">
            <span className="mr-2 text-zinc-400 dark:text-zinc-500">
              {chapterLabel(chapter.kind, chapter.number)}
            </span>
            {chapter.title}
          </h1>
          <div className="mt-3 flex items-center justify-between gap-4 text-xs text-zinc-400 dark:text-zinc-500">
            <p>
              {chapter.volumeIdx !== null && book.volumes[chapter.volumeIdx - 1] && (
                <span className="mr-3">{book.volumes[chapter.volumeIdx - 1]}</span>
              )}
              {formatCount(chapter.chars)}
            </p>
            <Link
              href={`${base}/chapters/${current}/edit`}
              className="shrink-0 rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
            >
              编辑本章
            </Link>
          </div>
        </header>

        <ChapterTextView
          initialView={compression?.content ? 'compressed' : 'original'}
          compressed={
            <CompressPanel
              bookId={id}
              idx={current}
              initialContent={compression?.content ?? null}
              initialChars={compression?.chars ?? null}
              initialRatio={compression?.ratio ?? null}
              initialModel={compression?.model ?? null}
              initialThinking={compression?.thinking ?? false}
              initialAgentName={compression?.agentName ?? null}
              ratioMax={compression?.ratioMax ?? chapter.ratioMax}
              ratioMin={compression?.ratioMin ?? chapter.ratioMin}
              originalChars={chapter.chars}
              agents={agents.map((agent) => ({
                id: agent.id,
                name: agent.name,
                model: agent.model,
              }))}
              initialAgentId={compression?.agentId ?? null}
            />
          }
          original={
            <article className="text-[17px] leading-8 text-zinc-800 dark:text-zinc-200">
              {paragraphs.map((paragraph, i) => (
                <p key={i} className="mb-4 indent-8">
                  {paragraph}
                </p>
              ))}
            </article>
          }
        />

        <nav className="mt-12 flex items-center justify-between gap-4 border-t border-zinc-200 pt-6 text-sm dark:border-zinc-800">
          {prev !== null ? (
            <Link
              href={`${base}/chapters/${prev}`}
              className="rounded-md border border-zinc-200 px-4 py-2 text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              ← 上一章
            </Link>
          ) : (
            <span />
          )}
          {next !== null ? (
            <Link
              href={`${base}/chapters/${next}`}
              className="rounded-md border border-zinc-200 px-4 py-2 text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              下一章 →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      </main>
    </div>
  );
}
