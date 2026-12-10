'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  compressChapter,
  removeCompression,
  type CompressionState,
} from '@/server/compression-actions';

function RunButton({ hasContent }: { hasContent: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
    >
      {pending ? '浓缩中…' : hasContent ? '重新压缩' : 'AI 浓缩本章'}
    </button>
  );
}

export function CompressPanel({
  bookId,
  idx,
  initialContent,
  initialChars,
  initialRatio,
  initialModel,
  initialThinking,
  ratioMax,
  ratioMin,
  originalChars,
  model,
}: {
  bookId: string;
  idx: number;
  initialContent: string | null;
  initialChars: number | null;
  initialRatio: number | null;
  initialModel: string | null;
  initialThinking: boolean;
  ratioMax: number;
  ratioMin: number;
  originalChars: number;
  model: string;
}) {
  const [state, action] = useActionState<CompressionState, FormData>(compressChapter, null);
  const [open, setOpen] = useState(true);

  const content = state?.ok ? (state.content ?? null) : initialContent;
  const chars = state?.ok ? (state.chars ?? null) : initialChars;

  const ratio = state?.ok
    ? chars && originalChars > 0
      ? Math.round((chars / originalChars) * 100)
      : null
    : initialRatio
      ? Math.round(initialRatio * 100)
      : null;

  // 老数据没有记录模型，显示「未记录」而不是拿当前配置冒充
  const shownModel = state?.ok ? (state.model ?? model) : (initialModel ?? '未记录');
  const shownThinking = state?.ok ? (state.thinking ?? false) : initialThinking;

  if (!content) {
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <form action={action}>
          <input type="hidden" name="bookId" value={bookId} />
          <input type="hidden" name="idx" value={idx} />
          <RunButton hasContent={false} />
        </form>
        <span className="text-xs text-zinc-400 dark:text-zinc-500">
          用 {model} 压成原文 {Math.round(ratioMax * 100)}% 以内的「缩微版」
        </span>
        {state?.error && (
          <span className="text-xs text-red-600 dark:text-red-400">{state.error}</span>
        )}
      </div>
    );
  }

  return (
    <section className="mb-8 rounded-lg border border-zinc-200 dark:border-zinc-800">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
        <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">浓缩版</span>
          <span>
            {chars} 字 / 原文 {originalChars} 字{ratio ? `（${ratio}%）` : ''}
          </span>
          {ratio !== null && ratio > Math.round(ratioMax * 100) && (
            <span className="text-amber-600 dark:text-amber-500">
              超出 {Math.round(ratioMax * 100)}% 上限
            </span>
          )}
          <span className="text-zinc-400 dark:text-zinc-500">
            {shownModel} · {shownThinking ? '思考' : '未思考'} · 上限{' '}
            {Math.round(ratioMax * 100)}% / 下限 {Math.round(ratioMin * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="underline-offset-4 hover:underline"
          >
            {open ? '收起' : '展开'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <form action={action}>
            <input type="hidden" name="bookId" value={bookId} />
            <input type="hidden" name="idx" value={idx} />
            <RunButton hasContent />
          </form>
          <form action={removeCompression}>
            <input type="hidden" name="bookId" value={bookId} />
            <input type="hidden" name="idx" value={idx} />
            <button
              type="submit"
              className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-500 transition-colors hover:border-red-200 hover:text-red-600 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-red-900 dark:hover:text-red-400"
            >
              删除
            </button>
          </form>
        </div>
      </div>

      {open && (
        <div className="px-4 py-4 text-[15px] leading-8 whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">
          {content}
        </div>
      )}

      {state?.error && (
        <p className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">{state.error}</p>
      )}
    </section>
  );
}
