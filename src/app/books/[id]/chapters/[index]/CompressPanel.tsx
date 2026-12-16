'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  compressChapter,
  removeCompression,
  saveManualCompression,
  type CompressionState,
  type ManualCompressionState,
} from '@/server/compression-actions';

function RunButton({ hasContent, disabled }: { hasContent: boolean; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
    >
      {pending ? '浓缩中…' : hasContent ? '重新压缩' : 'AI 浓缩本章'}
    </button>
  );
}

function ManualEditor({
  action,
  bookId,
  idx,
  draft,
  onDraftChange,
  onCancel,
}: {
  action: (payload: FormData) => void;
  bookId: string;
  idx: number;
  draft: string;
  onDraftChange: (value: string) => void;
  onCancel: () => void;
}) {
  const { pending } = useFormStatus();

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="bookId" value={bookId} />
      <input type="hidden" name="idx" value={idx} />
      <textarea
        name="content"
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        rows={10}
        placeholder="把手工整理的浓缩正文粘贴到这里"
        className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm leading-7 text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600"
      />
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending || !draft.trim()}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {pending ? '保存中…' : '保存浓缩正文'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-zinc-200 px-4 py-2 text-sm text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          取消
        </button>
      </div>
    </form>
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
  initialAgentName,
  ratioMax,
  ratioMin,
  originalChars,
  agents,
  initialAgentId,
}: {
  bookId: string;
  idx: number;
  initialContent: string | null;
  initialChars: number | null;
  initialRatio: number | null;
  initialModel: string | null;
  initialThinking: boolean;
  initialAgentName: string | null;
  ratioMax: number;
  ratioMin: number;
  originalChars: number;
  agents: { id: string; name: string; model: string }[];
  initialAgentId: string | null;
}) {
  const [state, action] = useActionState<CompressionState, FormData>(compressChapter, null);
  const [manualState, manualAction] = useActionState<ManualCompressionState, FormData>(
    saveManualCompression,
    null,
  );
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialContent ?? '');
  const [compressAgentId, setCompressAgentId] = useState(
    initialAgentId && agents.some((agent) => agent.id === initialAgentId)
      ? initialAgentId
      : agents[0]?.id ?? '',
  );

  const chosenAgent = useMemo(
    () => agents.find((agent) => agent.id === compressAgentId) ?? null,
    [agents, compressAgentId],
  );

  useEffect(() => {
    if (manualState?.ok) setEditing(false);
  }, [manualState]);

  const saved = manualState?.ok
    ? {
        content: manualState.content ?? initialContent,
        chars: manualState.chars ?? initialChars,
        ratio: manualState.ratio ?? initialRatio,
      }
    : state?.ok
      ? {
          content: state.content ?? initialContent,
          chars: state.chars ?? initialChars,
          ratio:
            state.chars && originalChars > 0 ? state.chars / originalChars : initialRatio,
        }
      : {
          content: initialContent,
          chars: initialChars,
          ratio: initialRatio,
        };

  const content = saved.content;
  const chars = saved.chars;
  const ratio = saved.ratio !== null ? Math.round(saved.ratio * 100) : null;

  const quality = !content
    ? null
    : manualState?.ok
      ? { label: '手工填写', tone: 'neutral' as const }
      : saved.ratio === null
        ? { label: '未记录比例', tone: 'neutral' as const }
        : saved.ratio < ratioMin
          ? { label: `低于下限 ${Math.round(ratioMin * 100)}%`, tone: 'warn' as const }
          : saved.ratio > ratioMax
            ? { label: `超出上限 ${Math.round(ratioMax * 100)}%`, tone: 'warn' as const }
            : { label: '比例合格', tone: 'ok' as const };

  // 老数据没有记录智能体或模型时显示「未记录」，不拿当前配置冒充
  const shownAgentName = manualState?.ok
    ? '手工填写'
    : state?.ok
      ? (state.agentName ?? '未记录智能体')
      : (initialAgentName ?? '未记录智能体');
  const shownModel = manualState?.ok
    ? '手工填写'
    : state?.ok
      ? (state.model ?? '未记录')
      : (initialModel ?? '未记录');
  const shownThinking = manualState?.ok ? false : state?.ok ? (state.thinking ?? false) : initialThinking;

  if (!content) {
    return (
      <div className="mb-6 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        {!editing ? (
          <div className="flex flex-wrap items-center gap-3">
            <form action={action} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="bookId" value={bookId} />
              <input type="hidden" name="idx" value={idx} />
              <select
                name="agentId"
                value={compressAgentId}
                onChange={(event) => setCompressAgentId(event.target.value)}
                className="rounded-md border border-zinc-200 bg-transparent px-2 py-1 text-xs text-zinc-600 outline-none dark:border-zinc-800 dark:text-zinc-300"
              >
                {agents.length === 0 && <option value="">未配置智能体</option>}
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {agent.model}
                  </option>
                ))}
              </select>
              <RunButton hasContent={false} disabled={!compressAgentId} />
            </form>
            <button
              type="button"
              onClick={() => {
                setDraft('');
                setEditing(true);
              }}
              className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              手工填写
            </button>
            <span className="text-xs text-zinc-400 dark:text-zinc-500">
              {chosenAgent
                ? `用 ${chosenAgent.name}（${chosenAgent.model}）压成原文 ${Math.round(ratioMax * 100)}% 以内的「缩微版」`
                : `请先配置一个智能体，再压缩成原文 ${Math.round(ratioMax * 100)}% 以内的「缩微版」`}
            </span>
          </div>
        ) : (
          <ManualEditor
            action={manualAction}
            bookId={bookId}
            idx={idx}
            draft={draft}
            onDraftChange={setDraft}
            onCancel={() => setEditing(false)}
          />
        )}

        {state?.error && (
          <p className="mt-2 text-xs text-red-600 dark:text-red-400">{state.error}</p>
        )}
        {manualState?.error && (
          <p className="mt-2 text-xs text-red-600 dark:text-red-400">{manualState.error}</p>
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
            {chars} 字 / 原文 {originalChars} 字{ratio !== null ? `（${ratio}%）` : ''}
          </span>
          {quality && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] ${
                quality.tone === 'warn'
                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
                  : quality.tone === 'ok'
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                    : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
              }`}
            >
              {quality.label}
            </span>
          )}
          <span className="text-zinc-400 dark:text-zinc-500">
            来源 {shownAgentName} · {shownModel} · {shownThinking ? '思考' : '未思考'} · 允许{' '}
            {Math.round(ratioMin * 100)}%–{Math.round(ratioMax * 100)}%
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
          <button
            type="button"
            onClick={() => {
              setDraft(content);
              setEditing(true);
              setOpen(true);
            }}
            className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            编辑
          </button>
          <form action={action} className="flex items-center gap-2">
            <input type="hidden" name="bookId" value={bookId} />
            <input type="hidden" name="idx" value={idx} />
            <select
              name="agentId"
              value={compressAgentId}
              onChange={(event) => setCompressAgentId(event.target.value)}
              className="rounded-md border border-zinc-200 bg-transparent px-2 py-1 text-xs text-zinc-600 outline-none dark:border-zinc-800 dark:text-zinc-300"
            >
              {agents.length === 0 && <option value="">未配置智能体</option>}
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name} · {agent.model}
                </option>
              ))}
            </select>
            <RunButton hasContent disabled={!compressAgentId} />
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

      {editing ? (
        <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
          <ManualEditor
            action={manualAction}
            bookId={bookId}
            idx={idx}
            draft={draft}
            onDraftChange={setDraft}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        open && (
          <div className="px-4 py-4 text-[15px] leading-8 whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">
            {content}
          </div>
        )
      )}

      {state?.error && (
        <p className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">{state.error}</p>
      )}
      {manualState?.error && (
        <p className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">{manualState.error}</p>
      )}
    </section>
  );
}
