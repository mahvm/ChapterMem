import { connection } from 'next/server';
import { getAiSettings, PROVIDER_PRESETS } from '@/server/ai/settings';
import { getSettingsOverview } from '@/server/settings-overview';
import { WorkspaceShell } from '../workspace-shell';
import { SettingsPanel } from './SettingsPanel';

export const instant = false;

export const metadata = { title: '设置' };

export default async function SettingsPage() {
  await connection();
  const [settings, overview] = await Promise.all([
    getAiSettings(),
    getSettingsOverview(),
  ]);

  return (
    <WorkspaceShell active="settings">
      <div className="mb-8">
        <h1 className="home-serif text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl dark:text-zinc-50">
          设置
        </h1>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          管理本机模型接口与写作偏好。
        </p>
      </div>

      <SettingsPanel
        settings={{
          baseUrl: settings.baseUrl,
          model: settings.model,
          hasApiKey: Boolean(settings.apiKey),
          contextBudget: settings.contextBudget,
          maxOutputTokens: settings.maxOutputTokens,
          taskThinking: settings.taskThinking,
        }}
        presets={PROVIDER_PRESETS}
        overview={overview}
      />
    </WorkspaceShell>
  );
}
