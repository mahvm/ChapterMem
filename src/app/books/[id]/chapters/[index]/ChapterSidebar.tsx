'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ChapterLite, ChapterWorkflowStatus } from '@/server/books';
import { formatChapterTitle, type ChapterKind } from '@/server/parse/chapter-title';
import {
  createVolumeAction,
  deleteVolumeAction,
  importChaptersAction,
  quickCreateChapter,
  quickDeleteChapter,
  reorderChapterTreeAction,
  setWorkflowStatusAction,
} from '@/server/chapter-tree-actions';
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

const STATUS_META: Record<ChapterWorkflowStatus, { label: string; className: string }> = {
  draft: { label: '草稿', className: 'bg-zinc-400' },
  writing: { label: '写作中', className: 'bg-sky-500' },
  review: { label: '待确认', className: 'bg-amber-500' },
  done: { label: '已完成', className: 'bg-emerald-500' },
};

type VolumeGroup = {
  key: string;
  name: string;
  volumeIdx: number | null;
  chapters: ChapterLite[];
};

type DragItem =
  | { type: 'chapter'; idx: number }
  | { type: 'volume'; volumeIdx: number };

type MenuState =
  | { kind: 'background'; x: number; y: number }
  | { kind: 'volume'; x: number; y: number; volumeIdx: number }
  | { kind: 'chapter'; x: number; y: number; idx: number };

function normalizeVolumeName(name: string, index: number): string {
  const value = name.trim();
  if (!value) return `第${index}卷`;
  return /^第?[0-9一二三四五六七八九十百千万零〇两]+卷/.test(value)
    ? value
    : `第${index}卷 ${value}`;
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
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [query, setQuery] = useState('');
  const [chapterList, setChapterList] = useState(chapters);
  const [volumeNames, setVolumeNames] = useState(volumes);
  const [titles, setTitles] = useState<Record<number, string>>(() =>
    Object.fromEntries(chapters.map((chapter) => [chapter.idx, chapter.title])),
  );
  const [chars, setChars] = useState<Record<number, number>>(() =>
    Object.fromEntries(chapters.map((chapter) => [chapter.idx, chapter.chars])),
  );
  const [closedVolumes, setClosedVolumes] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dragItem, setDragItem] = useState<DragItem | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draggingRef = useRef(false);
  const scrollRef = useRef<HTMLElement | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setChapterList(chapters);
    setVolumeNames(volumes);
    setTitles(Object.fromEntries(chapters.map((chapter) => [chapter.idx, chapter.title])));
    setChars(Object.fromEntries(chapters.map((chapter) => [chapter.idx, chapter.chars])));
  }, [chapters, volumes]);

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
    const closeMenu = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };

    window.addEventListener(CHAPTER_TITLE_EVENT, onTitle);
    window.addEventListener(CHAPTER_CHARS_EVENT, onChars);
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(CHAPTER_TITLE_EVENT, onTitle);
      window.removeEventListener(CHAPTER_CHARS_EVENT, onChars);
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [bookId]);

  useEffect(() => {
    const onMove = (event: globalThis.MouseEvent) => {
      if (!draggingRef.current) return;
      setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, event.clientX)));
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
    const result: VolumeGroup[] = volumeNames.map((name, index) => ({
      key: `v:${index + 1}`,
      name: normalizeVolumeName(name, index),
      volumeIdx: index + 1,
      chapters: [],
    }));

    result.push({ key: 'none', name: '未分卷', volumeIdx: null, chapters: [] });
    const byKey = new Map(result.map((group) => [group.key, group]));
    for (const chapter of chapterList) {
      const key = chapter.volumeIdx === null ? 'none' : `v:${chapter.volumeIdx}`;
      (byKey.get(key) ?? byKey.get('none')!).chapters.push(chapter);
    }
    return result;
  }, [chapterList, volumeNames]);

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

  const run = useCallback(
    async (action: () => Promise<{ ok: boolean; error?: string }>) => {
      setError(null);
      setPending(true);
      try {
        const result = await action();
        if (!result.ok) setError(result.error ?? '操作失败');
        return result.ok;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '操作失败');
        return false;
      } finally {
        setPending(false);
      }
    },
    [],
  );

  const persistTree = useCallback(
    async (nextChapters = chapterList, nextVolumes = volumeNames) => {
      const ok = await run(() =>
        reorderChapterTreeAction({
          bookId,
          chapters: nextChapters.map((chapter) => ({
            idx: chapter.idx,
            volumeIdx: chapter.volumeIdx,
          })),
          volumes: nextVolumes,
        }).then((result) => {
          if (result.ok && result.mapping && result.mapping[current] !== undefined) {
            const nextIdx = result.mapping[current];
            if (nextIdx !== current) {
              window.setTimeout(() => router.replace(`${base}/chapters/${nextIdx}`), 0);
            }
          }
          return result;
        }),
      );
      if (ok) router.refresh();
    },
    [base, bookId, chapterList, current, router, run, volumeNames],
  );

  const handleCreateChapter = async (
    afterIdx?: number,
    volumeIdx: number | null = null,
  ) => {
    const ok = await run(() => quickCreateChapter({ bookId, afterIdx, volumeIdx }));
    if (ok) router.refresh();
  };

  const handleCreateVolume = async () => {
    const name = window.prompt('新卷名称', `第${volumeNames.length + 1}卷`);
    if (name === null) return;
    const ok = await run(() => createVolumeAction({ bookId, name }));
    if (ok) router.refresh();
  };

  const handleDeleteVolume = async (volumeIdx: number) => {
    const name = volumeNames[volumeIdx - 1] ?? `第${volumeIdx}卷`;
    if (!window.confirm(`删除「${name}」？该卷章节会移到未分卷，不会删除正文。`)) return;
    const ok = await run(() => deleteVolumeAction({ bookId, volumeIdx }));
    if (ok) router.refresh();
  };

  const handleDeleteChapter = async (idx: number) => {
    const chapter = chapterList.find((item) => item.idx === idx);
    const label = chapter ? formatChapterTitle(chapter.title, idx, chapter.kind) : `第${idx}章`;
    if (!window.confirm(`删除「${label}」？此操作不可恢复。`)) return;
    const ok = await run(() => quickDeleteChapter({ bookId, idx }));
    if (!ok) return;
    if (idx === current) router.push(base);
    else router.refresh();
  };

  const handleStatus = async (idx: number, status: ChapterWorkflowStatus) => {
    const ok = await run(() => setWorkflowStatusAction({ bookId, idx, status }));
    if (!ok) return;
    setChapterList((prev) =>
      prev.map((chapter) =>
        chapter.idx === idx ? { ...chapter, workflowStatus: status } : chapter,
      ),
    );
    router.refresh();
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    const formData = new FormData();
    formData.set('bookId', bookId);
    formData.set('file', file);
    const ok = await run(() => importChaptersAction(formData));
    if (ok) router.refresh();
    if (importRef.current) importRef.current.value = '';
  };

  const dropChapter = useCallback(
    (targetVolumeIdx: number | null, beforeIdx?: number) => {
      if (!dragItem || dragItem.type !== 'chapter') return;
      const from = chapterList.find((chapter) => chapter.idx === dragItem.idx);
      if (!from) return;

      const moved: ChapterLite = { ...from, volumeIdx: targetVolumeIdx };
      const rest = chapterList.filter((chapter) => chapter.idx !== from.idx);
      const targetPosition =
        beforeIdx === undefined
          ? -1
          : rest.findIndex((chapter) => chapter.idx === beforeIdx);

      if (targetPosition >= 0) {
        rest.splice(targetPosition, 0, moved);
      } else if (targetVolumeIdx === null) {
        rest.push(moved);
      } else {
        let last = -1;
        rest.forEach((chapter, index) => {
          if (chapter.volumeIdx === targetVolumeIdx) last = index;
        });
        rest.splice(last + 1, 0, moved);
      }

      setChapterList(rest);
      setDropKey(null);
      void persistTree(rest, volumeNames);
    },
    [chapterList, dragItem, persistTree, volumeNames],
  );

  const dropVolume = useCallback(
    (targetVolumeIdx: number) => {
      if (!dragItem || dragItem.type !== 'volume') return;
      const from = dragItem.volumeIdx;
      if (from === targetVolumeIdx) return;

      const nextVolumes = [...volumeNames];
      const [movedName] = nextVolumes.splice(from - 1, 1);
      nextVolumes.splice(targetVolumeIdx - 1, 0, movedName);

      const remap = new Map<number, number>();
      nextVolumes.forEach((_, index) => remap.set(index + 1, index + 1));
      remap.set(from, targetVolumeIdx);
      if (from < targetVolumeIdx) {
        for (let i = from + 1; i <= targetVolumeIdx; i += 1) remap.set(i, i - 1);
      } else {
        for (let i = targetVolumeIdx; i < from; i += 1) remap.set(i, i + 1);
      }

      const nextChapters = chapterList.map((chapter) =>
        chapter.volumeIdx === null
          ? chapter
          : { ...chapter, volumeIdx: remap.get(chapter.volumeIdx) ?? chapter.volumeIdx },
      );

      setVolumeNames(nextVolumes);
      setChapterList(nextChapters);
      setDropKey(null);
      void persistTree(nextChapters, nextVolumes);
    },
    [chapterList, dragItem, persistTree, volumeNames],
  );

  const onDrop = (event: DragEvent, group: VolumeGroup, beforeIdx?: number) => {
    event.preventDefault();
    if (dragItem?.type === 'volume') dropVolume(group.volumeIdx ?? 1);
    else dropChapter(group.volumeIdx, beforeIdx);
    setDragItem(null);
  };

  const openMenu = (event: MouseEvent, next: MenuState) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ ...next, x: event.clientX, y: event.clientY });
  };

  const menuChapter = menu?.kind === 'chapter'
    ? chapterList.find((chapter) => chapter.idx === menu.idx)
    : null;

  const visible = !collapsed;

  return (
    <aside
      className="toc-aside sticky top-12 hidden h-[calc(100vh-3rem)] shrink-0 flex-col border-r border-zinc-200 lg:flex dark:border-zinc-800"
      style={{ '--toc-width': `${width}px` } as CSSProperties}
      onContextMenu={(event) => openMenu(event, { kind: 'background', x: 0, y: 0 })}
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

        <div className="mb-2 flex items-center gap-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => void handleCreateChapter(current)}
            className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            +章
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void handleCreateVolume()}
            className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            +卷
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => importRef.current?.click()}
            className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            导入
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".txt,.md,text/plain"
            className="hidden"
            onChange={(event) => void handleImport(event.target.files?.[0])}
          />
          <a
            href={`/api/books/${bookId}/export?type=original`}
            className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            导出
          </a>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {bookName}
            </p>
            <p className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
              {author ? `${author} · ` : ''}
              {chapterList.length} 章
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

        {error && (
          <p className="mt-2 rounded bg-red-50 px-2 py-1 text-[11px] text-red-600 dark:bg-red-950 dark:text-red-400">
            {error}
          </p>
        )}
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
                  <div
                    key={group.key}
                    className={`mb-2 rounded-md ${dropKey === group.key ? 'bg-sky-50 dark:bg-sky-950/30' : ''}`}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDropKey(group.key);
                    }}
                    onDrop={(event) => onDrop(event, group)}
                  >
                    <button
                      type="button"
                      draggable={group.volumeIdx !== null && !query.trim()}
                      onDragStart={() => {
                        if (group.volumeIdx !== null) {
                          setDragItem({ type: 'volume', volumeIdx: group.volumeIdx });
                        }
                      }}
                      onDragEnd={() => {
                        setDragItem(null);
                        setDropKey(null);
                      }}
                      onClick={() =>
                        setClosedVolumes((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                      }
                      onContextMenu={(event) =>
                        group.volumeIdx !== null &&
                        openMenu(event, {
                          kind: 'volume',
                          x: event.clientX,
                          y: event.clientY,
                          volumeIdx: group.volumeIdx,
                        })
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
                          const status = STATUS_META[chapter.workflowStatus ?? 'draft'];
                          return (
                            <li
                              key={chapter.idx}
                              id={`toc-${chapter.idx}`}
                              draggable={!query.trim()}
                              onDragStart={() => setDragItem({ type: 'chapter', idx: chapter.idx })}
                              onDragEnd={() => {
                                setDragItem(null);
                                setDropKey(null);
                              }}
                              onDragOver={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setDropKey(`chapter:${chapter.idx}`);
                              }}
                              onDrop={(event) => {
                                event.stopPropagation();
                                onDrop(event, group, chapter.idx);
                              }}
                              onContextMenu={(event) =>
                                openMenu(event, {
                                  kind: 'chapter',
                                  x: event.clientX,
                                  y: event.clientY,
                                  idx: chapter.idx,
                                })
                              }
                              className={
                                dropKey === `chapter:${chapter.idx}`
                                  ? 'border-t border-sky-400'
                                  : ''
                              }
                            >
                              <Link
                                href={`${base}/chapters/${chapter.idx}`}
                                aria-current={active ? 'page' : undefined}
                                className={`toc-link ${active ? 'toc-link-active' : ''}`}
                              >
                                <span
                                  title={status.label}
                                  className={`size-1.5 shrink-0 rounded-full ${status.className}`}
                                />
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

      {menu && (
        <div
          className="fixed z-50 min-w-44 rounded-md border border-zinc-200 bg-white p-1 text-xs shadow-lg dark:border-zinc-800 dark:bg-zinc-900"
          style={{ left: Math.min(menu.x, window.innerWidth - 190), top: Math.min(menu.y, window.innerHeight - 260) }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {menu.kind === 'background' && (
            <>
              <button className={MENU_ITEM} onClick={() => void handleCreateChapter()}>
                新建章
              </button>
              <button className={MENU_ITEM} onClick={() => void handleCreateVolume()}>
                新建卷
              </button>
              <button className={MENU_ITEM} onClick={() => importRef.current?.click()}>
                导入文本
              </button>
              <a className={MENU_ITEM} href={`/api/books/${bookId}/export?type=original`}>
                导出原文
              </a>
              <a className={MENU_ITEM} href={`/api/books/${bookId}/export?type=compressed`}>
                导出浓缩版
              </a>
            </>
          )}

          {menu.kind === 'volume' && (
            <>
              <button
                className={MENU_ITEM}
                onClick={() => void handleCreateChapter(undefined, menu.volumeIdx)}
              >
                在此卷新建章
              </button>
              <button
                className={MENU_ITEM_DANGER}
                onClick={() => void handleDeleteVolume(menu.volumeIdx)}
              >
                删除本卷
              </button>
            </>
          )}

          {menu.kind === 'chapter' && menuChapter && (
            <>
              <button
                className={MENU_ITEM}
                onClick={() =>
                  void handleCreateChapter(menuChapter.idx, menuChapter.volumeIdx)
                }
              >
                在此章后新建
              </button>
              {(Object.keys(STATUS_META) as ChapterWorkflowStatus[]).map((status) => (
                <button
                  key={status}
                  className={MENU_ITEM}
                  onClick={() => void handleStatus(menuChapter.idx, status)}
                >
                  状态：{STATUS_META[status].label}
                </button>
              ))}
              <button
                className={MENU_ITEM_DANGER}
                onClick={() => void handleDeleteChapter(menuChapter.idx)}
              >
                删除本章
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

const MENU_ITEM =
  'block w-full rounded px-2 py-1.5 text-left text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800';
const MENU_ITEM_DANGER =
  'block w-full rounded px-2 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950';
