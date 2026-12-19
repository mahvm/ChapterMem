import Link from 'next/link';
import { connection } from 'next/server';
import { listAgents } from '@/server/discussions';
import {
  countVisibleMessages,
  getRecentMessages,
  getSession,
  listSessions,
} from '@/server/chat';
import { listChatFiles } from '@/server/chat-files';
import { newChatSession, removeChatSession } from '@/server/chat-actions';
import type { ChatAgentOption } from './ChatPanel';
import { ChatPanel } from './ChatPanel';

export const instant = false;

export const metadata = { title: 'AI 对话' };

type Props = { searchParams: Promise<{ sid?: string; error?: string }> };

export default async function ChatPage({ searchParams }: Props) {
  await connection();

  const { sid, error } = await searchParams;
  const [sessions, agents] = await Promise.all([listSessions(), listAgents()]);
  const agentOptions: ChatAgentOption[] = agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    model: agent.model,
  }));

  const activeId = sid ?? sessions[0]?.id ?? null;
  const active = activeId ? await getSession(activeId) : null;
  const activeAgent = active?.agentId
    ? agentOptions.find((agent) => agent.id === active.agentId) ?? null
    : null;
  const [history, files, visibleCount] = active
    ? await Promise.all([
        getRecentMessages(active.id, 30),
        listChatFiles(active.id),
        countVisibleMessages(active.id),
      ])
    : [[], [], 0];

  const initialMessages = history.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    thinking: m.thinking ?? undefined,
    thinkingMs: m.thinkingMs ?? undefined,
    failed: m.status === 'error',
  }));

  const initialHasMore = visibleCount > history.length;

  return (
    <div className="flex h-dvh w-full">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-200 sm:flex dark:border-zinc-800">
        <div className="border-b border-zinc-200 p-3 dark:border-zinc-800">
          {agents.length === 0 ? (
            <Link
              href="/discussions/agents"
              className="block rounded-md border border-zinc-200 px-3 py-2 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
            >
              请先创建智能体
            </Link>
          ) : (
            <form action={newChatSession} className="flex flex-col gap-2">
              <select
                name="agentId"
                required
                defaultValue=""
                className="w-full rounded-md border border-zinc-200 bg-transparent px-2 py-1.5 text-xs dark:border-zinc-800"
              >
                <option value="" disabled>选择智能体</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {agent.model}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
              >
                + 新对话
              </button>
            </form>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto p-2">
          {sessions.length === 0 && (
            <p className="px-2 py-6 text-center text-xs text-zinc-400 dark:text-zinc-500">
              还没有对话
            </p>
          )}

          <ul className="flex flex-col gap-0.5">
            {sessions.map((session) => {
              const activeItem = session.id === activeId;
              return (
                <li key={session.id} className="flex items-center gap-1">
                  <Link
                    href={`/chat?sid=${session.id}`}
                    className={`min-w-0 flex-1 truncate rounded-md px-2 py-2 text-sm transition-colors ${
                      activeItem
                        ? 'bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50'
                        : 'text-zinc-600 hover:bg-zinc-50 dark:text-zinc-400 dark:hover:bg-zinc-900'
                    }`}
                  >
                    {session.title || '未命名对话'}
                  </Link>
                  <form action={removeChatSession}>
                    <input type="hidden" name="id" value={session.id} />
                    <button
                      type="submit"
                      title="删除对话"
                      className="rounded px-1.5 py-1 text-xs text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950 dark:hover:text-red-400"
                    >
                      ×
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-zinc-200 p-3 dark:border-zinc-800">
          <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
            {activeAgent ? `${activeAgent.name} · ${activeAgent.model}` : '未选择智能体'}
          </div>
          <Link
            href="/"
            className="mt-1 block text-xs text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
          >
            ← 返回书库
          </Link>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {error ? (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        ) : null}

        {active ? (
          <ChatPanel
            key={active.id}
            sessionId={active.id}
            initialMessages={initialMessages}
            initialHasMore={initialHasMore}
            initialFiles={files}
            agents={agentOptions}
            agentId={active.agentId}
            model={activeAgent?.model ?? ''}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {agents.length === 0 ? '请先创建一个智能体' : '还没有对话，先新建一个'}
            </p>
            {agents.length > 0 ? (
              <form action={newChatSession} className="flex flex-col items-center gap-2">
                <select
                  name="agentId"
                  required
                  defaultValue=""
                  className="rounded-md border border-zinc-200 bg-transparent px-3 py-2 text-sm dark:border-zinc-800"
                >
                  <option value="" disabled>选择智能体</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} · {agent.model}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
                >
                  + 新对话
                </button>
              </form>
            ) : (
              <Link href="/discussions/agents" className="home-top-link">
                打开智能体管理 →
              </Link>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
