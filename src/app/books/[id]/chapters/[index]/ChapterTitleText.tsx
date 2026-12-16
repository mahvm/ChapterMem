'use client';

import { useEffect, useState } from 'react';
import {
  formatChapterTitle,
  type ChapterKind,
} from '@/server/parse/chapter-title';

export const CHAPTER_TITLE_EVENT = 'chaptermem:chapter-title';

export function ChapterTitleText({
  bookId,
  idx,
  kind,
  initialTitle,
  className,
}: {
  bookId: string;
  idx: number;
  kind: ChapterKind;
  initialTitle: string;
  className?: string;
}) {
  const [title, setTitle] = useState(initialTitle);

  useEffect(() => {
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId: string; idx: number; title: string }>).detail;
      if (detail?.bookId !== bookId || detail.idx !== idx) return;
      setTitle(detail.title);
    };

    window.addEventListener(CHAPTER_TITLE_EVENT, handle);
    return () => window.removeEventListener(CHAPTER_TITLE_EVENT, handle);
  }, [bookId, idx]);

  return <span className={className}>{formatChapterTitle(title, idx, kind)}</span>;
}
