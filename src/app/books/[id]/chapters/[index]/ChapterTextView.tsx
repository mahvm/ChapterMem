'use client';

import { useState, type ReactNode } from 'react';

type View = 'compressed' | 'original' | 'compare';

const TABS: { value: View; label: string }[] = [
  { value: 'compressed', label: '浓缩版' },
  { value: 'original', label: '原文' },
  { value: 'compare', label: '对照' },
];

export function ChapterTextView({
  compressed,
  original,
  initialView = 'compressed',
}: {
  compressed: ReactNode;
  original: ReactNode;
  initialView?: View;
}) {
  const [view, setView] = useState<View>(initialView);

  return (
    <section className="mb-8 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <div
        role="tablist"
        aria-label="章节正文视图"
        className="flex border-b border-zinc-200 bg-zinc-50/80 dark:border-zinc-800 dark:bg-zinc-950/60"
      >
        {TABS.map((tab) => {
          const active = view === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setView(tab.value)}
              className={`border-r border-zinc-200 px-4 py-2 text-xs transition-colors last:border-r-0 dark:border-zinc-800 ${
                active
                  ? 'border-b-2 border-b-sky-600 bg-white font-medium text-zinc-900 dark:border-b-sky-500 dark:bg-zinc-900 dark:text-zinc-50'
                  : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {view === 'compressed' && <div className="p-4">{compressed}</div>}

      {view === 'original' && <div className="p-5 sm:p-6">{original}</div>}

      {view === 'compare' && (
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <div className="min-w-0 rounded-lg border border-zinc-200 bg-zinc-50/40 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
            <div className="mb-3 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
              浓缩版
            </div>
            {compressed}
          </div>
          <div className="min-w-0 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-3 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
              原文
            </div>
            {original}
          </div>
        </div>
      )}
    </section>
  );
}
