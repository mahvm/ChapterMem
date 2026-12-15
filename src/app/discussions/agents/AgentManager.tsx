import Link from 'next/link';
import type { DiscussionAgent } from '@/server/discussions';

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

export function AgentManager({ agents }: { agents: DiscussionAgent[] }) {
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          已有智能体（{agents.length}）
        </h2>
        <Link
          href="/discussions/agents/new"
          className="rounded-md bg-zinc-900 px-3 py-1 text-xs text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          ＋ 新增智能体
        </Link>
      </div>

      {agents.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
          还没有智能体。
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((agent, index) => (
            <article
              key={agent.id}
              className="overflow-hidden rounded-xl border border-zinc-200 bg-white transition-colors hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
            >
              <Link href={`/discussions/agents/${agent.id}`} className="block p-4">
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
              </Link>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
