import Link from 'next/link';
import { connection } from 'next/server';
import { getAiSettings } from '@/server/ai/settings';
import { getMessages, getSession, listSessions } from '@/server/chat';
import { listChatFiles } from '@/server/chat-files';
import { newChatSession, removeChatSession } from '@/server/chat-actions';
import { ChatPanel } from './ChatPanel';

export const instant = false;

export const metadata = { title: 'AI 对话' };

type Props = { searchParams: Promise<{ sid?: string }> };

export default async function ChatPage({ searchParams }: Props) {
  await connection();

  const { sid } = await searchParams;
  const [sessions, settings] = await Promise.all([listSessions(), getAiSettings()]);

  const activeId = sid ?? sessions[0]?.id ?? null;
  const active = activeId ? await getSession(activeId) : null;
  const [history, files] = active
    ? await Promise.all([getMessages(active.id), listChatFiles(active.id)])
    : [[], []];

  const initialMessages = history
    .filter((m) => m.content.trim() !== '' || (m.thinking ?? '').trim() !== '')
    .map((m) => ({
      role: m.role,
      content: m.content,
      thinking: m.thinking ?? undefined,
      thinkingMs: m.thinkingMs ?? undefined,
      failed: m.status === 'error',
    }));

  return (
    <div className="flex h-dvh w-full">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-200 sm:flex dark:border-zinc-800">
        <div className="border-b border-zinc-200 p-3 dark:border-zinc-800">
          <form action={newChatSession}>
            <button
              type="submit"
              className="w-full rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              + 新对话
            </button>
          </form>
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
          <Link
            href="/settings/ai"
            className="block truncate text-xs text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            {settings.model}
          </Link>
          <Link
            href="/"
            className="mt-1 block text-xs text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
          >
            ← 返回书库
          </Link>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {active ? (
          <ChatPanel
            key={active.id}
            sessionId={active.id}
            initialMessages={initialMessages}
            initialFiles={files}
            model={settings.model}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              还没有对话，先新建一个
            </p>
            <form action={newChatSession}>
              <button
                type="submit"
                className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
              >
                + 新对话
              </button>
            </form>
            <Link
              href="/settings/ai"
              className="text-xs text-zinc-400 underline-offset-4 hover:underline dark:text-zinc-500"
            >
              先配置模型
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}
