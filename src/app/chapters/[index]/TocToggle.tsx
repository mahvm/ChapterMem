'use client';

import { useEffect, useState } from 'react';

const STORAGE_KEY = 'chaptermem:toc-collapsed';

/**
 * 目录折叠开关。
 * 折叠状态存在 <html data-toc="collapsed"> 上，由 CSS 控制布局，
 * 避免把整份目录数据传给客户端。
 */
export function TocToggle() {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY) === '1';
    setCollapsed(stored);
    document.documentElement.dataset.toc = stored ? 'collapsed' : '';
  }, []);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.documentElement.dataset.toc = next ? 'collapsed' : '';
    localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={collapsed ? '展开目录' : '收起目录'}
      title={collapsed ? '展开目录' : '收起目录'}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 text-sm text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
    >
      {collapsed ? '»' : '«'}
    </button>
  );
}
