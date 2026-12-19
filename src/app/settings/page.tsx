import { connection } from 'next/server';
import { PROVIDER_PRESETS } from '@/server/ai/settings';
import {
  getDefaultAgentId,
  getDefaultAgentSettings,
  listAgents,
} from '@/server/discussions';
import {
  getAiCallAgentStats,
  getAiCallStats,
  listAiCallAgents,
  listAiCallModels,
  listAiCalls,
  listAiCallScenes,
} from '@/server/ai/records';
import { getSettingsOverview } from '@/server/settings-overview';
import { getMcpStatus, type McpStatus } from '@/server/ai/mcp/status.ts';
import { WorkspaceShell } from '../workspace-shell';
import { SettingsPanel } from './SettingsPanel';

export const instant = false;

export const metadata = { title: '设置' };

type SearchParams = {
  agent?: string;
  scene?: string;
  status?: string;
  model?: string;
  from?: string;
  to?: string;
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await connection();
  const query = await searchParams;
  const tokenFilters = {
    agent: query.agent ?? 'all',
    scene: query.scene ?? 'all',
    status: query.status ?? 'all',
    model: query.model ?? 'all',
    from: query.from ?? '',
    to: query.to ?? '',
  };

  const [
    settings,
    overview,
    tokenStats,
    tokenAgentStats,
    tokenRecords,
    tokenAgents,
    tokenScenes,
    tokenModels,
    mcpStatus,
    defaultAgentId,
    agents,
  ] = await Promise.all([
    getDefaultAgentSettings(),
    getSettingsOverview(),
    getAiCallStats(tokenFilters),
    getAiCallAgentStats(tokenFilters),
    listAiCalls({ ...tokenFilters, limit: 50 }),
    listAiCallAgents(),
    listAiCallScenes(),
    listAiCallModels(),
    getMcpStatus(),
    getDefaultAgentId(),
    listAgents(),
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
          api: settings.api ?? 'auto',
          baseUrl: settings.baseUrl,
          model: settings.model,
          hasApiKey: Boolean(settings.apiKey),
          contextBudget: settings.contextBudget,
          maxOutputTokens: settings.maxOutputTokens,
          taskThinking: settings.taskThinking,
        }}
        presets={PROVIDER_PRESETS}
        agents={agents}
        defaultAgentId={defaultAgentId}
        mcpStatus={mcpStatus as McpStatus}
        overview={overview}
        tokenStats={{
          stats: tokenStats,
          agentStats: tokenAgentStats,
          records: tokenRecords,
          agents: tokenAgents,
          scenes: tokenScenes,
          models: tokenModels,
          filters: tokenFilters,
        }}
      />
    </WorkspaceShell>
  );
}
