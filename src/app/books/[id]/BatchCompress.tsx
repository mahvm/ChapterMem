'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  startBookCompression,
  stopBookCompression,
} from '@/server/compression-job-actions';
import { removeJobError } from '@/server/job-error-actions';
import { ERROR_CODE_LABEL } from '@/server/error-code';

type LiveStatus = 'starting' | 'streaming' | 'done' | 'stopped' | 'error';

type LiveState = {
  jobId: string;
  agentId: string;
  idx: number;
  attempt: number;
  status: LiveStatus;
  reasoning: string;
  content: string;
  message?: string;
  updatedAt: number;
};

type CompressionEventPayload =
  | { type: 'snapshot'; states: LiveState[] }
  | { type: 'chapter_start'; state: LiveState }
  | { type: 'attempt_start'; agentId: string; idx: number; attempt: number }
  | { type: 'reasoning_delta'; agentId: string; idx: number; text: string }
  | { type: 'text_delta'; agentId: string; idx: number; text: string }
  | { type: 'chapter_done' | 'chapter_stopped' | 'chapter_error'; state: LiveState }
  | { type: 'job_status'; status: 'running' | 'stopping' | 'stopped' | 'done' };

function LiveDetails({ title, text, open }: { title: string; text: string; open: boolean }) {
  const [expanded, setExpanded] = useState(open);

  return (
    <details
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="rounded-md border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
    >
      <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
        {title}（{text.length} 字）
      </summary>
      <div className="max-h-48 overflow-y-auto whitespace-pre-wrap border-t border-zinc-200 px-2.5 py-2 text-xs leading-6 text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
        {text || '（暂无内容）'}
      </div>
    </details>
  );
}

export type JobView = {
  id: string;
  status: 'running' | 'stopping' | 'stopped' | 'done';
  total: number;
  done: number;
  failed: number;
  currentIdx: number | null;
  concurrency: number;
  agentIds: string[];
  activeIdxs: number[];
} | null;

export function BatchCompress({
  bookId,
  initialJob,
  pendingCount,
  errors,
  agents,
}: {
  bookId: string;
  initialJob: JobView;
  pendingCount: number;
  agents: {
    id: string;
    name: string;
    model: string;
    thinking?: boolean;
    maxOutputTokens?: number;
  }[];
  errors: {
    id: number;
    idx: number;
    code: string;
    message: string;
    status: 'open' | 'resolved';
    occurrences: number;
    resolution: string | null;
  }[];
}) {
  const [job, setJob] = useState<JobView>(initialJob);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>(
    agents[0] ? [agents[0].id] : [],
  );
  const [concurrency, setConcurrency] = useState(1);
  const [liveStates, setLiveStates] = useState<Record<string, LiveState>>({});
  const router = useRouter();

  const maxConcurrency = Math.max(1, selectedAgentIds.length);
  const effectiveConcurrency = Math.min(concurrency, maxConcurrency);

  const active = job?.status === 'running' || job?.status === 'stopping';
  const jobId = job?.id;

  useEffect(() => {
    if (!active || !jobId) return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/compression-jobs/${jobId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const next = (await res.json()) as NonNullable<JobView>;
        setJob(next);
        if (next.status !== 'running' && next.status !== 'stopping') {
          router.refresh();
        }
      } catch {
        // 网络抖动忽略，下次轮询继续
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [active, jobId, router]);

  useEffect(() => {
    if (!active || !jobId) return;

    const source = new EventSource(`/api/compression-jobs/${jobId}/events`);

    const putState = (state: LiveState) => {
      setLiveStates((current) => ({ ...current, [state.agentId]: state }));
    };

    const append = (agentId: string, idx: number, field: 'reasoning' | 'content', text: string) => {
      setLiveStates((current) => {
        const previous = current[agentId];
        const base: LiveState = previous && previous.idx === idx
          ? previous
          : {
              jobId,
              agentId,
              idx,
              attempt: 0,
              status: 'streaming',
              reasoning: '',
              content: '',
              updatedAt: Date.now(),
            };

        return {
          ...current,
          [agentId]: {
            ...base,
            status: 'streaming',
            [field]: `${base[field]}${text}`.slice(0, 50000),
            updatedAt: Date.now(),
          },
        };
      });
    };

    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as CompressionEventPayload;

        if (payload.type === 'snapshot') {
          setLiveStates(Object.fromEntries(payload.states.map((state) => [state.agentId, state])));
          return;
        }

        if (payload.type === 'chapter_start' || payload.type.endsWith('_done') || payload.type.endsWith('_stopped') || payload.type.endsWith('_error')) {
          if ('state' in payload) putState(payload.state);
          return;
        }

        if (payload.type === 'attempt_start') {
          setLiveStates((current) => {
            const previous = current[payload.agentId];
            if (!previous || previous.idx !== payload.idx) return current;
            return {
              ...current,
              [payload.agentId]: {
                ...previous,
                attempt: payload.attempt,
                status: 'streaming',
                reasoning: '',
                content: '',
                updatedAt: Date.now(),
              },
            };
          });
          return;
        }

        if (payload.type === 'reasoning_delta') {
          append(payload.agentId, payload.idx, 'reasoning', payload.text);
          return;
        }

        if (payload.type === 'text_delta') {
          append(payload.agentId, payload.idx, 'content', payload.text);
          return;
        }

        if (payload.type === 'job_status') {
          setJob((current) => (current ? { ...current, status: payload.status } : current));
          if (payload.status === 'done' || payload.status === 'stopped') {
            source.close();
            router.refresh();
          }
        }
      } catch {
        // ignore malformed event
      }
    };

    return () => source.close();
  }, [active, jobId, router]);

  async function abortAgent(agentId: string) {
    if (!jobId) return;
    try {
      await fetch(`/api/compression-jobs/${jobId}/abort?agentId=${encodeURIComponent(agentId)}`, {
        method: 'POST',
      });
    } catch {
      // 网络抖动忽略；下次仍可重试
    }
  }

  if (active && job) {
    const percent = job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;

    return (
      <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-zinc-700 dark:text-zinc-300">
            压缩中 {job.done}/{job.total}
            {job.failed > 0 && (
              <span className="ml-2 text-red-600 dark:text-red-400">失败 {job.failed}</span>
            )}
            <span className="ml-2 text-xs text-zinc-400 dark:text-zinc-500">
              {job.activeIdxs.length > 0
                ? `进行中 ${job.activeIdxs.length} 章：${job.activeIdxs.join('、')}`
                : '等待领取章节'}
            </span>
          </span>

          <form action={stopBookCompression}>
            <input type="hidden" name="jobId" value={job.id} />
            <input type="hidden" name="bookId" value={bookId} />
            <button
              type="submit"
              disabled={job.status === 'stopping'}
              className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:border-red-200 hover:text-red-600 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-red-900 dark:hover:text-red-400"
            >
              {job.status === 'stopping' ? '停止中…' : '停止整批压缩'}
            </button>
          </form>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div
            className="h-full rounded-full bg-zinc-900 transition-all dark:bg-zinc-100"
            style={{ width: `${percent}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
          {percent}% · 完成后自动刷新
        </p>

        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {job.agentIds.map((agentId) => {
            const agent = agents.find((item) => item.id === agentId);
            const state = liveStates[agentId];
            const streaming = state?.status === 'starting' || state?.status === 'streaming';

            return (
              <div
                key={agentId}
                className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">
                      {agent?.name ?? agentId}
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                      {state
                        ? `第 ${state.idx} 章 · 第 ${state.attempt + 1} 次生成 · ${state.status}`
                        : '等待领取章节'}
                    </div>
                  </div>

                  {streaming && (
                    <button
                      type="button"
                      onClick={() => void abortAgent(agentId)}
                      className="rounded border border-red-200 px-2 py-1 text-[11px] text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                    >
                      停止当前章，继续下一章
                    </button>
                  )}
                </div>

                {state?.message && (
                  <p className="mb-2 text-[11px] text-red-600 dark:text-red-400">
                    {state.message}
                  </p>
                )}

                <div className="flex flex-col gap-1.5">
                  <LiveDetails
                    title="思考过程"
                    text={state?.reasoning ?? ''}
                    open={streaming}
                  />
                  <LiveDetails
                    title="正文草稿"
                    text={state?.content ?? ''}
                    open={streaming}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <form action={startBookCompression} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="bookId" value={bookId} />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">执行智能体</span>
            {agents.length === 0 && (
              <span className="text-xs text-red-600 dark:text-red-400">请先配置智能体</span>
            )}
            {agents.map((agent) => {
              const checked = selectedAgentIds.includes(agent.id);
              return (
                <label
                  key={agent.id}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${
                    checked
                      ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300'
                      : 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  <input
                    type="checkbox"
                    name="agentIds"
                    value={agent.id}
                    checked={checked}
                    onChange={() => {
                      const next = selectedAgentIds.includes(agent.id)
                        ? selectedAgentIds.filter((id) => id !== agent.id)
                        : [...selectedAgentIds, agent.id];
                      setSelectedAgentIds(next);
                      if (concurrency > next.length) {
                        setConcurrency(Math.max(1, next.length));
                      }
                    }}
                    className="size-3"
                  />
                  <span className="flex flex-col leading-4">
                    <span>{agent.name}</span>
                    <span className="text-[10px] opacity-70">
                      {agent.model} · {agent.thinking ? '思考' : '不思考'} ·{' '}
                      {agent.maxOutputTokens && agent.maxOutputTokens > 0
                        ? `输出 ${agent.maxOutputTokens}`
                        : '输出不限'}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <button
            type="submit"
            disabled={selectedAgentIds.length === 0}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            并发压缩整本
          </button>
          <label className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            并发
            <select
              name="concurrency"
              value={effectiveConcurrency}
              onChange={(event) => setConcurrency(Number(event.target.value))}
              className="rounded-md border border-zinc-200 bg-transparent px-2 py-1 text-xs text-zinc-600 outline-none dark:border-zinc-800 dark:text-zinc-300"
            >
              {Array.from({ length: maxConcurrency }, (_, index) => index + 1).map((value) => (
                <option key={value} value={value}>
                  {value}
                  {value === maxConcurrency ? '（最多为所选智能体数）' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            <input type="checkbox" name="recompress" className="size-3.5" />
            全部重压（否则跳过已压缩的 {pendingCount} 章中的已完成部分）
          </label>
        </form>
      </div>

      {job && job.agentIds.length > 0 && (
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
          本次压缩智能体：
          {job.agentIds
            .map((id) => agents.find((agent) => agent.id === id)?.name ?? id)
            .join('、')}
        </p>
      )}

      <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
        待压缩 {pendingCount} 章，多个 worker 同时领取章节，可随时停止。
        {job &&
          (job.status === 'done' || job.status === 'stopped') &&
          ` 上次：完成 ${job.done} 章，失败 ${job.failed} 章${job.status === 'stopped' ? '（已停止）' : ''}。`}
      </p>

      {errors.length > 0 && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50/60 p-3 dark:border-red-900 dark:bg-red-950/30">
          <p className="text-xs font-medium text-red-600 dark:text-red-400">
            失败的章节（{errors.filter((e) => e.status === 'open').length} 未解决 /
            共 {errors.length} 条）
          </p>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {errors.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5"
              >
                <Link
                  href={`/books/${bookId}/chapters/${item.idx}`}
                  className="text-red-700 underline underline-offset-4 dark:text-red-300"
                >
                  第 {item.idx} 章
                </Link>
                <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] text-red-700 dark:bg-red-950 dark:text-red-300">
                  {ERROR_CODE_LABEL[item.code] ?? item.code}
                </span>
                {item.status === 'resolved' ? (
                  <span className="text-emerald-600 dark:text-emerald-500">已解决</span>
                ) : (
                  <span className="text-amber-600 dark:text-amber-500">未解决</span>
                )}
                {item.occurrences > 1 && (
                  <span className="text-zinc-400 dark:text-zinc-500">×{item.occurrences}</span>
                )}
                <span className="text-zinc-500 dark:text-zinc-400">{item.message}</span>
                <form action={removeJobError}>
                  <input type="hidden" name="id" value={item.id} />
                  <button
                    type="submit"
                    className="rounded border border-zinc-200 px-1.5 py-0.5 text-[11px] text-zinc-500 transition-colors hover:border-red-200 hover:text-red-600 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-red-900 dark:hover:text-red-400"
                  >
                    删除
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
            同一章同一种错误只保留一条未解决记录；点章节名可打开该章单独重试。
          </p>
        </div>
      )}
    </div>
  );
}
