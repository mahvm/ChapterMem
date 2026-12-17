import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { formatCount, getBookMeta, getChapter, listChapters } from '@/server/books';
import { getCompression } from '@/server/compression';
import { listAgents } from '@/server/discussions';
import { formatChapterTitle } from '@/server/parse/chapter-title';
import { ChapterSidebar } from './ChapterSidebar';
import { ChapterTitleText } from './ChapterTitleText';
import { ChapterTextView } from './ChapterTextView';

export const instant = false;

type Props = {
  params: Promise<{ id: string; index: string }>;
  searchParams: Promise<{ view?: string; read?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, index } = await params;
  const chapter = await getChapter(id, Number(index));
  if (!chapter) return { title: '未找到章节' };
  return { title: formatChapterTitle(chapter.title, Number(index), chapter.kind) };
}

export default async function ChapterPage({ params, searchParams }: Props) {
  await connection();
  const { id, index } = await params;
  const query = await searchParams;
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

  const total = chapters.length;
  const base = `/books/${id}`;
  const nextIdx = chapters.find((item) => item.idx > current)?.idx ?? null;
  const initialView = query.view === 'compressed' || query.view === 'original' ? query.view : 'original';

  return (
    <div className="flex w-full flex-1 flex-col">
      <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-zinc-200 bg-white/95 px-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="flex min-w-0 items-center gap-3 text-xs">
          <Link
            href={base}
            className="shrink-0 text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            ← 退出
          </Link>
          <span className="truncate font-medium text-zinc-800 dark:text-zinc-100">
            {book.name}
          </span>
          <span className="hidden shrink-0 text-zinc-300 dark:text-zinc-700 sm:inline">
            /
          </span>
          <ChapterTitleText
            bookId={id}
            idx={current}
            kind={chapter.kind}
            initialTitle={chapter.title}
            className="shrink-0 truncate text-zinc-400 dark:text-zinc-500"
          />
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[11px] text-zinc-400 dark:text-zinc-500">
          <span className="tabular-nums">本章 {formatCount(chapter.chars)}</span>
          <span className="hidden tabular-nums sm:inline">
            全书 {formatCount(book.totalChars)}
          </span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <ChapterSidebar
          bookId={id}
          base={base}
          bookName={book.name}
          author={book.author}
          volumes={book.volumes}
          chapters={chapters}
          current={current}
        />

      <main className="min-w-0 flex-1 overflow-hidden">
        <ChapterTextView
          bookId={id}
          idx={current}
          chapterTitle={chapter.title}
          chapterKind={chapter.kind}
          initialRevision={chapter.revision}
          originalBody={chapter.body}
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
          initialView={initialView}
          nextIdx={nextIdx}
          autoRead={query.read === '1'}
        />

      </main>
      </div>
    </div>
  );
}
