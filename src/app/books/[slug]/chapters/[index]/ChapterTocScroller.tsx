'use client';

import { useEffect } from 'react';

/**
 * 打开章节页时，把目录里的当前章滚动到可视区域中间。
 * 只调整目录容器自身的 scrollTop，不带动整个页面。
 */
export function ChapterTocScroller({ activeId }: { activeId: string }) {
  useEffect(() => {
    const item = document.getElementById(activeId);
    const box = item?.closest<HTMLElement>('[data-toc-scroll]');
    if (!item || !box) return;

    box.scrollTop = item.offsetTop - box.clientHeight / 2 + item.clientHeight / 2;
  }, [activeId]);

  return null;
}
