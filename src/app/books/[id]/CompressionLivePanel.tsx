'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { CompressionLiveState } from './useCompressionLive';

type Status = CompressionLiveState['status'];

const STATUS_LABEL: Record<Status, string> = {
  starting: '启动中',
  streaming: '输出中',
  done: '已完成',
  stopped: '已停止',
  error: '失败',
};

function MessageText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded || text.length <= 1200 ? text : `${text.slice(0, 1200)}…`;

  return (
    <>
      <span className="whitespace-pre-wrap">{shown}</span>
      {text.length > 1200 && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="ml-2 text-[11px] text-zinc-400 underline underline-offset-2 hover:text-zinc-700 dark:hover:text-zinc-200"
        >
          {expanded ? '收起' : `展开 ${text.length} 字`}
        </button>
      )}
    </>
  );
}

function AgentThread({
  agentId,
  agent,
  state,
  bookId,
  onAbort,
}: {
  agentId: string;
  agent?: { name: string; model: string };
  state?: CompressionLiveState;
  bookId: string;
  onAbort: (agentId: string) => void;
}) {
  const streaming = state?.status === 'starting' || state?.status === 'streaming';
  const reasoning = state?.reasoning ?? '';
  const content = state?.content ?? '';
  const hasOutput = Boolean(reasoning || content);

  return (
    <article className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-100 px-3 py-2.5 dark:border-zinc-900">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
              {(agent?.name ?? agentId).slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">
                {agent?.name ?? agentId}
              </p>
              <p className="truncate text-[10px] text-zinc-400">{agent?.model ?? '模型未记录'}</p>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-zinc-400">
            {state ? (
              <>
                第 {state.idx} 章 · 第 {state.attempt + 1} 次 · {STATUS_LABEL[state.status]}
              </>
            ) : (
              '等待领取章节'
            )}
          </p>
        </div>

        {streaming && (
          <button
            type="button"
            onClick={() => onAbort(agentId)}
            className="rounded border border-red-200 px-2 py-1 text-[10px] text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
          >
            停止当前章
          </button>
        )}
      </header>

      <div className="flex flex-col gap-3 px-3 py-3">
        {state?.message && (
          <div className="rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-2 text-[11px] leading-5 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
            {state.message}
          </div>
        )}

        {!state && (
          <p className="py-2 text-center text-[11px] text-zinc-400">等待领取章节</p>
        )}

        {state && !hasOutput && (
          <p className="thinking-shimmer py-2 text-center text-[11px] text-zinc-400">
            {streaming ? '正在连接模型' : '等待输出'}
          </p>
        )}

        {reasoning && (
          <div>
            <div className="mb-1 flex items-center gap-2 text-[10px] text-zinc-400">
              <span>思考过程</span>
              <span>{reasoning.length} 字</span>
              {streaming && <span className="thinking-shimmer">生成中</span>}
            </div>
            <div
              className={`max-h-52 overflow-y-auto rounded-lg border border-dashed px-2.5 py-2 text-[11px] leading-6 ${
                streaming
                  ? 'border-zinc-300 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                  : 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400'
              }`}
            >
              <MessageText text={reasoning} />
            </div>
          </div>
        )}

        {content && (
          <div>
            <div className="mb-1 flex items-center gap-2 text-[10px] text-zinc-400">
              <span>正文输出</span>
              <span>{content.length} 字</span>
            </div>
            <div className="max-h-72 overflow-y-auto rounded-xl rounded-tl-sm bg-zinc-100 px-3 py-2 text-xs leading-7 text-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
              <MessageText text={content} />
              {streaming && (
                <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-zinc-500 align-middle" />
              )}
            </div>
          </div>
        )}

        {state && (
          <Link
            href={`/books/${bookId}/chapters/${state.idx}`}
            className="self-start text-[10px] text-zinc-400 underline underline-offset-2 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            打开第 {state.idx} 章
          </Link>
        )}
      </div>
    </article>
  );
}

export function CompressionLivePanel({
  bookId,
  agentIds,
  agents,
  liveStates,
  active,
  job,
  onAbortAgent,
}: {
  bookId: string;
  agentIds: string[];
  agents: { id: string; name: string; model: string }[];
  liveStates: Record<string, CompressionLiveState>;
  active: boolean;
  job: { done: number; total: number; status: string } | null;
  onAbortAgent: (agentId: string) => void;
}) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const signature = agentIds
    .map((id) => `${id}:${liveStates[id]?.updatedAt ?? 0}:${liveStates[id]?.content.length ?? 0}`)
    .join('|');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [signature]);

  return (
    <aside className="home-card flex min-h-0 flex-col overflow-hidden xl:sticky xl:top-6 xl:h-[calc(100vh-3rem)]">
      <div className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="home-serif text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              压缩过程
            </h2>
            <p className="mt-1 text-[11px] text-zinc-400">
              每个智能体的思考与正文输出
            </p>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] ${
              active
                ? 'bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400'
            }`}
          >
            {active ? '实时' : '未运行'}
          </span>
        </div>

        {job && (
          <div className="mt-3 flex items-center justify-between text-[11px] text-zinc-400">
            <span>
              进度 {job.done}/{job.total}
            </span>
            <span>{job.status}</span>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {agentIds.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <p className="text-xs text-zinc-400">
              启动批量压缩后，这里会显示每个智能体的实时输出。
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {agentIds.map((agentId) => (
              <AgentThread
                key={agentId}
                agentId={agentId}
                agent={agents.find((item) => item.id === agentId)}
                state={liveStates[agentId]}
                bookId={bookId}
                onAbort={onAbortAgent}
              />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="border-t border-zinc-200 px-4 py-2 text-[10px] text-zinc-400 dark:border-zinc-800">
        只读事件流 · 没有用户提问窗口
      </div>
    </aside>
  );
}
