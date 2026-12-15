'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { removeAgentAction } from '@/server/discussion-actions';
import type { BookSummary } from '@/server/books';
import type { DiscussionAgent, DiscussionAgentFile } from '@/server/discussions';
import { AgentForm } from './AgentForm';

const AVATAR_COLORS = [
  'bg-sky-600',
  'bg-violet-600',
  'bg-emerald-600',
  'bg-amber-600',
  'bg-rose-600',
  'bg-cyan-600',
  'bg-indigo-600',
  'bg-teal-600',
  'bg-fuchsia-600',
];

function avatarColor(index: number): string {
  return AVATAR_COLORS[index % AVATAR_COLORS.length];
}

function formatBudget(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${Math.round(value / 1000)}k`;
  return String(value);
}

function summary(agent: DiscussionAgent): string {
  const parts = [
    agent.thinking ? '思考开启' : '思考关闭',
    `上下文 ${formatBudget(agent.contextBudget)}`,
  ];

  if (agent.pinnedMaterials.length > 0) {
    parts.push(`正本 ${agent.pinnedMaterials.length} 份`);
  }

  if (agent.toolPolicy.allowlist.length > 0) {
    parts.push(`工具白名单 ${agent.toolPolicy.allowlist.length} 项`);
  }

  return parts.join(' · ');
}

export function AgentManager({
  agents,
  books,
  filesByAgent,
}: {
  agents: DiscussionAgent[];
  books: BookSummary[];
  filesByAgent: Record<string, DiscussionAgentFile[]>;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const selectedIndex = agents.findIndex((agent) => agent.id === selectedId);
  const selected = selectedIndex >= 0 ? agents[selectedIndex] : null;

  return (
    <div className="flex flex-col gap-6">
      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            已有智能体（{agents.length}）
          </h2>
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setShowCreate((value) => !value);
            }}
            className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {showCreate ? '收起新增' : '＋ 新增智能体'}
          </button>
        </div>

        {showCreate && (
          <div className="mb-4 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
            <h3 className="mb-4 text-sm font-medium text-zinc-800 dark:text-zinc-100">
              添加智能体
            </h3>
            <AgentForm
              books={books}
              files={[]}
              onCreated={() => {
                setShowCreate(false);
                router.refresh();
              }}
            />
          </div>
        )}

        {agents.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
            还没有智能体。
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {agents.map((agent, index) => {
              const active = selectedId === agent.id;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    setSelectedId(active ? null : agent.id);
                  }}
                  className={`rounded-xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-sky-400 bg-sky-50/60 dark:border-sky-700 dark:bg-sky-950/30'
                      : 'border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700 dark:hover:bg-zinc-950'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-medium text-white ${avatarColor(index)}`}
                    >
                      {agent.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">
                        {agent.name}
                      </div>
                      <div className="mt-1 truncate text-xs text-zinc-400 dark:text-zinc-500">
                        {agent.model}
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 line-clamp-2 min-h-[2.5rem] text-xs leading-5 text-zinc-500 dark:text-zinc-400">
                    {agent.description || '暂无人设简介'}
                  </p>

                  <div className="mt-3 border-t border-zinc-100 pt-3 text-[11px] text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
                    {summary(agent)}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selected && (
        <section className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-medium text-zinc-900 dark:text-zinc-50">
                {selected.name}
              </h2>
              <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-500">
                {selected.baseUrl} · {selected.model}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded-md border border-zinc-200 px-3 py-1 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
              >
                收起
              </button>
              <form action={removeAgentAction}>
                <input type="hidden" name="id" value={selected.id} />
                <button
                  type="submit"
                  className="rounded-md border border-red-200 px-3 py-1 text-xs text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950"
                >
                  删除
                </button>
              </form>
            </div>
          </div>

          <AgentForm
            key={selected.id}
            agent={selected}
            books={books}
            files={filesByAgent[selected.id] ?? []}
          />
        </section>
      )}
    </div>
  );
}
