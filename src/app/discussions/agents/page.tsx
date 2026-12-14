import Link from 'next/link';
import { connection } from 'next/server';
import { listBooks } from '@/server/books';
import { listAgents } from '@/server/discussions';
import { removeAgentAction } from '@/server/discussion-actions';
import { AgentForm } from './AgentForm';

export const instant = false;
export const metadata = { title: '智能体配置' };

export default async function AgentsPage() {
  await connection();
  const [agents, books] = await Promise.all([listAgents(), listBooks()]);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
      <nav className="mb-6 flex items-center gap-4 text-sm">
        <Link
          href="/discussions"
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回讨论
        </Link>
      </nav>

      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
          智能体配置
        </h1>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          每个智能体可以单独使用不同接口、模型、密钥、人设和资料。
        </p>
      </header>

      <section className="mb-10 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
        <h2 className="mb-4 text-sm font-medium text-zinc-700 dark:text-zinc-300">添加智能体</h2>
        <AgentForm books={books} />
      </section>

      <section className="flex flex-col gap-5">
        <h2 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          已有智能体（{agents.length}）
        </h2>

        {agents.length === 0 && (
          <p className="rounded-lg border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
            还没有智能体。
          </p>
        )}

        {agents.map((agent) => (
          <article
            key={agent.id}
            className="rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-medium text-zinc-900 dark:text-zinc-50">
                  {agent.name}
                </h3>
                <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-500">
                  {agent.baseUrl} · {agent.model}
                </p>
              </div>
              <form action={removeAgentAction}>
                <input type="hidden" name="id" value={agent.id} />
                <button
                  type="submit"
                  className="rounded-md border border-red-200 px-3 py-1 text-xs text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950"
                >
                  删除
                </button>
              </form>
            </div>

            <AgentForm agent={agent} books={books} />
          </article>
        ))}
      </section>
    </main>
  );
}
