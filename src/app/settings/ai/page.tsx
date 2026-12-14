import Link from 'next/link';
import { connection } from 'next/server';
import { getAiSettings, PROVIDER_PRESETS } from '@/server/ai/settings';
import { AiSettingsForm } from './AiSettingsForm';

export const instant = false;

export const metadata = { title: 'AI 设置' };

export default async function AiSettingsPage() {
  await connection();
  const settings = await getAiSettings();

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
      <nav className="mb-6 flex items-center gap-4 text-sm">
        <Link
          href="/chat"
          className="text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回对话
        </Link>
        <Link
          href="/"
          className="text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
        >
          书库
        </Link>
      </nav>

      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          AI 设置
        </h1>
        <p className="mt-2 text-sm leading-6 text-zinc-500 dark:text-zinc-400">
          所有服务商统一走 OpenAI 兼容协议。本地 Ollama 填
          <code className="mx-1 rounded bg-black/[.06] px-1.5 py-0.5 text-xs dark:bg-white/[.08]">
            http://127.0.0.1:11434/v1
          </code>
          即可，不需要密钥。
        </p>
      </header>

      <AiSettingsForm
        presets={PROVIDER_PRESETS}
        initial={{
          baseUrl: settings.baseUrl,
          model: settings.model,
          contextBudget: settings.contextBudget,
          modelContextLimit: settings.modelContextLimit,
          modelContextSource: settings.modelContextSource,
          maxOutputTokens: settings.maxOutputTokens,
          taskThinking: settings.taskThinking,
        }}
        hasKey={Boolean(settings.apiKey)}
      />
    </main>
  );
}
