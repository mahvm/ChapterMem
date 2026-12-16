'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import Link from 'next/link';
import type { ChapterLite } from '@/server/books';
import { formatChapterTitle, type ChapterKind } from '@/server/parse/chapter-title';
import {
  CHAPTER_CHARS_EVENT,
  CHAPTER_TITLE_EVENT,
  type ChapterCharsEventDetail,
  type ChapterTitleEventDetail,
} from './chapter-title-events';

const COLLAPSED_KEY = 'chaptermem:toc-collapsed';
const WIDTH_KEY = 'chaptermem:toc-width';
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 220;
const MAX_WIDTH = 520;

type VolumeGroup = {
  key: string;
  name: string;
  chapters: ChapterLite[];
};

function normalizeVolumeName(name: string, index: number): string {
  const value = name.trim();
  if (!value) return '未分卷';
  return /^第?[0-9一二三四五六七八九十百千]+卷/.test(value) ? value : `第${index + 1}卷 ${value}`;
}

function HighlightedTitle({ text, query }: { text: string; query: string }) {
  const keyword = query.trim();
  if (!keyword) return <>{text}</>;

  const at = text.toLowerCase().indexOf(keyword.toLowerCase());
  if (at < 0) return <>{text}</>;

  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded bg-amber-200 px-0.5 text-inherit dark:bg-amber-500/40">
        {text.slice(at, at + keyword.length)}
      </mark>
      {text.slice(at + keyword.length)}
    </>
  );
}

export function ChapterSidebar({
  bookId,
  base,
  bookName,
  author,
  volumes,
  chapters,
  current,
}: {
  bookId: string;
  base: string;
  bookName: string;
  author: string | null;
  volumes: string[];
  chapters: ChapterLite[];
  current: number;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [query, setQuery] = useState('');
  const [titles, setTitles] = useState<Record<number, string>>(() =>
    Object.fromEntries(chapters.map((chapter) => [chapter.idx, chapter.title])),
  );
  const [chars, setChars] = useState<Record<number, number>>(() =>
    Object.fromEntries(chapters.map((chapter) => [chapter.idx, chapter.chars])),
  );
  const [closedVolumes, setClosedVolumes] = useState<Record<string, boolean>>({});
  const draggingRef = useRef(false);
  const scrollRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const storedCollapsed = localStorage.getItem(COLLAPSED_KEY) === '1';
    setCollapsed(storedCollapsed);
    document.documentElement.dataset.toc = storedCollapsed ? 'collapsed' : '';

    const storedWidth = Number(localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(storedWidth)) {
      setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, storedWidth)));
    }
  }, []);

  useEffect(() => {
    const onTitle = (event: Event) => {
      const detail = (event as CustomEvent<ChapterTitleEventDetail>).detail;
      if (detail?.bookId !== bookId) return;
      setTitles((prev) => ({ ...prev, [detail.idx]: detail.title }));
    };
    const onChars = (event: Event) => {
      const detail = (event as CustomEvent<ChapterCharsEventDetail>).detail;
      if (detail?.bookId !== bookId) return;
      setChars((prev) => ({ ...prev, [detail.idx]: detail.chars }));
    };

    window.addEventListener(CHAPTER_TITLE_EVENT, onTitle);
    window.addEventListener(CHAPTER_CHARS_EVENT, onChars);
    return () => {
      window.removeEventListener(CHAPTER_TITLE_EVENT, onTitle);
      window.removeEventListener(CHAPTER_CHARS_EVENT, onChars);
    };
  }, [bookId]);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, event.clientX));
      setWidth(next);
    };
    const onUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.cursor = '';
      localStorage.setItem(WIDTH_KEY, String(width));
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [width]);

  const groups = useMemo<VolumeGroup[]>(() => {
    const map = new Map<string, VolumeGroup>();

    for (const chapter of chapters) {
      const volumeKey = chapter.volumeIdx === null ? 'none' : String(chapter.volumeIdx);
      if (!map.has(volumeKey)) {
        const name =
          chapter.volumeIdx === null
            ? '未分卷'
            : normalizeVolumeName(volumes[chapter.volumeIdx - 1] ?? '', chapter.volumeIdx - 1);
        map.set(volumeKey, { key: volumeKey, name, chapters: [] });
      }
      map.get(volumeKey)!.chapters.push(chapter);
    }

    return [...map.values()];
  }, [chapters, volumes]);

  const filteredGroups = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return groups;

    return groups
      .map((group) => ({
        ...group,
        chapters: group.chapters.filter((chapter) =>
          formatChapterTitle(titles[chapter.idx] ?? chapter.title, chapter.idx, chapter.kind)
            .toLowerCase()
            .includes(keyword),
        ),
      }))
      .filter((group) => group.chapters.length > 0);
  }, [groups, query, titles]);

  const scrollToCurrent = () => {
    const item = document.getElementById(`toc-${current}`);
    const box = scrollRef.current;
    if (!item || !box) return;
    box.scrollTop = item.offsetTop - box.clientHeight / 2 + item.clientHeight / 2;
  };

  useEffect(() => {
    const timer = window.setTimeout(scrollToCurrent, 0);
    return () => window.clearTimeout(timer);
  }, [current]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.documentElement.dataset.toc = next ? 'collapsed' : '';
    localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
  };

  const visible = !collapsed;

  return (
    <aside
      className="toc-aside sticky top-12 hidden h-[calc(100vh-3rem)] shrink-0 flex-col border-r border-zinc-200 lg:flex dark:border-zinc-800"
      style={{ '--toc-width': `${width}px` } as CSSProperties}
    >
      {!visible && (
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label="展开目录"
          title="展开目录"
          className="flex h-full w-full items-center justify-center text-xs text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          <span className="[writing-mode:vertical-rl]">目录</span>
        </button>
      )}

      <div className="toc-collapsible border-b border-zinc-200 px-3 py-3 dark:border-zinc-800">
        <div className="mb-2 flex items-center gap-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索目录"
            className="h-8 min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <button
            type="button"
            onClick={scrollToCurrent}
            title="回到当前章"
            className="h-8 rounded-md border border-zinc-200 px-2 text-[11px] text-zinc-500 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            当前
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {bookName}
            </p>
            <p className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
              {author ? `${author} · ` : ''}
              {chapters.length} 章
            </p>
          </div>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? '展开目录' : '收起目录'}
            title={collapsed ? '展开目录' : '收起目录'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 text-sm text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            {collapsed ? '»' : '«'}
          </button>
        </div>
      </div>

      {visible && (
        <>
          <nav
            ref={scrollRef}
            data-toc-scroll
            className="toc-collapsible flex-1 overflow-y-auto px-2 py-2 text-sm"
          >
            {filteredGroups.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-zinc-400 dark:text-zinc-500">
                没有匹配的章节
              </p>
            ) : (
              filteredGroups.map((group) => {
                const closed = query.trim() ? false : closedVolumes[group.key];
                return (
                  <div key={group.key} className="mb-2">
                    <button
                      type="button"
                      onClick={() =>
                        setClosedVolumes((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                      }
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-500 transition-colors hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                    >
                      <span className="w-3 shrink-0 text-[10px]">{closed ? '▸' : '▾'}</span>
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-zinc-400 dark:text-zinc-600">
                        {group.chapters.length}章
                      </span>
                    </button>

                    {!closed && (
                      <ul className="ml-3 border-l border-zinc-100 pl-1 dark:border-zinc-900">
                        {group.chapters.map((chapter) => {
                          const active = chapter.idx === current;
                          const title = formatChapterTitle(
                            titles[chapter.idx] ?? chapter.title,
                            chapter.idx,
                            chapter.kind as ChapterKind,
                          );
                          return (
                            <li key={chapter.idx} id={`toc-${chapter.idx}`}>
                              <Link
                                href={`${base}/chapters/${chapter.idx}`}
                                aria-current={active ? 'page' : undefined}
                                className={`toc-link ${active ? 'toc-link-active' : ''}`}
                              >
                                <span className="toc-name">
                                  <HighlightedTitle text={title} query={query} />
                                </span>
                                <span className="toc-chars" data-chars-idx={chapter.idx}>
                                  {chars[chapter.idx] ?? chapter.chars}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })
            )}
          </nav>

          <div
            className="toc-resize-handle"
            onMouseDown={(event) => {
              draggingRef.current = true;
              document.body.style.cursor = 'col-resize';
              event.preventDefault();
            }}
          />
        </>
      )}
    </aside>
  );
}
