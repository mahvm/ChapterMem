import Link from 'next/link';
import { connection } from 'next/server';
import { listBooks } from '@/server/books';
import { listAgentFiles, listAgents } from '@/server/discussions';
import { AgentManager } from './AgentManager';

export const instant = false;
export const metadata = { title: '智能体配置' };

export default async function AgentsPage() {
  await connection();
  const [agents, books] = await Promise.all([listAgents(), listBooks()]);

  const filesByAgent: Record<string, Awaited<ReturnType<typeof listAgentFiles>>> = {};
  for (const agent of agents) {
    filesByAgent[agent.id] = await listAgentFiles(agent.id);
  }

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

      <AgentManager agents={agents} books={books} filesByAgent={filesByAgent} />
    </main>
  );
}
