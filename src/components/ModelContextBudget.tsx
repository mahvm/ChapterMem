'use client';

import { useState, useTransition } from 'react';

type Source = 'known' | 'probe' | 'manual';

export function ModelContextBudget({
  inputName,
  baseUrl,
  model,
  apiKey,
  initialBudget,
  initialLimit,
  initialSource,
}: {
  inputName: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  initialBudget: number;
  initialLimit?: number | null;
  initialSource?: Source;
}) {
  const [budget, setBudget] = useState(initialBudget);
  const [limit, setLimit] = useState<number | null>(initialLimit ?? null);
  const [source, setSource] = useState<Source>(initialSource ?? 'manual');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [probing, startProbe] = useTransition();

  const probe = () => {
    setError('');
    setNote('');
    startProbe(async () => {
      try {
        const res = await fetch('/api/model-context', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ baseUrl, model, apiKey: apiKey || null }),
        });
        const data = await res.json() as {
          error?: string;
          limit?: number | null;
          source?: Source;
          note?: string;
        };

        if (!res.ok) {
          setError(data.error ?? '探测失败');
          return;
        }

        const nextLimit = data.limit ?? null;
        const nextSource = data.source ?? 'manual';
        setLimit(nextLimit);
        setSource(nextSource);
        setNote(data.note ?? '');

        if (nextLimit && budget > nextLimit - 1024) {
          setBudget(Math.max(2000, nextLimit - 1024));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          上下文预算（token）
        </span>
        <button
          type="button"
          onClick={probe}
          disabled={probing || !baseUrl || !model}
          className="rounded border border-zinc-200 px-2 py-0.5 text-[11px] text-zinc-500 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-400"
        >
          {probing ? '检测中…' : '检测模型上下文'}
        </button>
      </div>

      <input
        name={inputName}
        type="number"
        min={2000}
        max={2000000}
        step={1000}
        value={budget}
        onChange={(event) => setBudget(Number(event.target.value) || 2000)}
        className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600"
      />

      <input type="hidden" name="modelContextLimit" value={limit ?? ''} />
      <input type="hidden" name="modelContextSource" value={source} />

      <p className="text-xs leading-6 text-zinc-400 dark:text-zinc-500">
        {limit
          ? `模型上下文上限 ${limit.toLocaleString()}（来源：${source}）`
          : '未识别模型上下文上限；请按服务商文档手动填写。'}
        {note ? ` ${note}` : ''}
      </p>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
