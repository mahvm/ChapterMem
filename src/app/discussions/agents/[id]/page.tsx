import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { listBooks } from '@/server/books';
import { removeAgentAction } from '@/server/discussion-actions';
import { getAgent, listAgentFiles } from '@/server/discussions';
import { AgentForm } from '../AgentForm';

export const instant = false;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  const { id } = await params;
  const agent = await getAgent(id);
  return { title: agent ? `${agent.name} · 智能体设置` : '智能体不存在' };
}

export default async function AgentSettingsPage({ params }: Props) {
  await connection();
  const { id } = await params;
  const agent = await getAgent(id);
  if (!agent) notFound();

  const [books, files] = await Promise.all([listBooks(), listAgentFiles(id)]);

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
      <nav className="mb-6 flex items-center gap-4 text-sm">
        <Link
          href="/discussions/agents"
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回智能体列表
        </Link>
      </nav>

      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          {agent.name}
        </h1>
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
          {agent.baseUrl} · {agent.model}
        </p>
      </header>

      <section className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
        <AgentForm agent={agent} books={books} files={files} />
      </section>

      <section className="mt-5 flex items-center justify-between rounded-xl border border-red-200 p-4 dark:border-red-950">
        <div>
          <div className="text-sm font-medium text-red-700 dark:text-red-400">删除智能体</div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            会同时删除该智能体的私有资料目录和历史快照。
          </p>
        </div>
        <form action={removeAgentAction}>
          <input type="hidden" name="id" value={agent.id} />
          <button
            type="submit"
            className="rounded-md border border-red-300 px-3 py-1 text-xs text-red-700 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
          >
            删除
          </button>
        </form>
      </section>
    </main>
  );
}
