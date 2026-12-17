'use client';

import { useEffect, useRef } from 'react';
import { fontFamilyCss, type FontPreset } from './formatBody';

export function ReadAloudView({
  title,
  sourceLabel,
  sentences,
  sentenceIndex,
  speaking,
  paused,
  font,
  fontSize,
  lineHeight,
  contentWidth,
  onPause,
  onResume,
  onPrevious,
  onNext,
  onStop,
}: {
  title: string;
  sourceLabel: string;
  sentences: string[];
  sentenceIndex: number;
  speaking: boolean;
  paused: boolean;
  font: FontPreset;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  onPause: () => void;
  onResume: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onStop: () => void;
}) {
  const activeRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [sentenceIndex]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-zinc-200 bg-white/90 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">
              {title || '未命名章节'}
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              正在朗读{sourceLabel} · {sentenceIndex >= 0 ? `${sentenceIndex + 1}/${sentences.length}` : `${sentences.length} 句`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPrevious}
              disabled={sentenceIndex <= 0}
              className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 transition-colors hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              上一句
            </button>
            {paused ? (
              <button
                type="button"
                onClick={onResume}
                className="rounded bg-zinc-900 px-3 py-1 text-[11px] font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
              >
                继续
              </button>
            ) : (
              <button
                type="button"
                onClick={onPause}
                disabled={!speaking}
                className="rounded bg-zinc-900 px-3 py-1 text-[11px] font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
              >
                暂停
              </button>
            )}
            <button
              type="button"
              onClick={onNext}
              disabled={sentenceIndex < 0 || sentenceIndex >= sentences.length - 1}
              className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 transition-colors hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              下一句
            </button>
            <button
              type="button"
              onClick={onStop}
              className="rounded border border-red-200 px-2 py-1 text-[11px] text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
            >
              结束朗读
            </button>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10">
        <article
          className="mx-auto text-zinc-800 dark:text-zinc-200"
          style={{
            maxWidth: `${contentWidth}%`,
            fontSize: `${fontSize + 1}px`,
            lineHeight: lineHeight + 0.15,
            fontFamily: fontFamilyCss(font),
          }}
        >
          {sentences.map((sentence, index) => (
            <span
              key={`${index}-${sentence.slice(0, 8)}`}
              ref={index === sentenceIndex ? activeRef : undefined}
              className={`rounded px-0.5 transition-colors ${
                index === sentenceIndex
                  ? 'bg-amber-200/80 text-zinc-950 shadow-[0_0_0_4px_rgba(253,230,138,0.45)] dark:bg-amber-500/40 dark:text-white'
                  : index < sentenceIndex
                    ? 'text-zinc-400 dark:text-zinc-500'
                    : ''
              }`}
            >
              {sentence}
            </span>
          ))}
        </article>
      </div>
    </div>
  );
}
