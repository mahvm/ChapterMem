import Link from 'next/link';
import { connection } from 'next/server';
import { WorkspaceShell } from '../../workspace-shell';
import { NewWorkForm } from './NewWorkForm';

export const instant = false;

export default async function NewWorkPage() {
  await connection();

  return (
    <WorkspaceShell active="works">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div>
            <h1 className="home-serif text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
              新建作品
            </h1>
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
              从一部空稿开始，先写起来。
            </p>
          </div>
          <Link href="/books" className="home-top-link">
            返回我的作品
          </Link>
        </div>

        <section className="home-card p-5 sm:p-6">
          <NewWorkForm />
        </section>
      </div>
    </WorkspaceShell>
  );
}
