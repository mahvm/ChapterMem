import Link from 'next/link';
import { connection } from 'next/server';
import { listBooks } from '@/server/books';
import { AgentForm } from '../AgentForm';

export const instant = false;
export const metadata = { title: '新增智能体' };

export default async function NewAgentPage() {
  await connection();
  const books = await listBooks();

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
          新增智能体
        </h1>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          创建后可以在独立设置页配置模型、人设、工具和私有资料。
        </p>
      </header>

      <section className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
        <AgentForm books={books} />
      </section>
    </main>
  );
}
