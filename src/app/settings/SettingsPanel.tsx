'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AiSettingsForm } from './AiSettingsForm';
import { setDefaultAgentAction } from './settings-actions';
import type { DiscussionAgent } from '@/server/discussions';
import type { McpStatus } from '@/server/ai/mcp/status.ts';
import { ReadAloudSettings } from './ReadAloudSettings';
import { WritingPreferencesForm } from './WritingPreferencesForm';

type Preset = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
};

type SectionId =
  | 'overview'
  | 'writing'
  | 'appearance'
  | 'listening'
  | 'model'
  | 'tokens'
  | 'storage';

type AiCallStat = {
  total: number;
  success: number;
  failed: number;
  cancelled: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  unknownUsage: number;
};

type AiAgentStat = {
  agentId: string;
  agentName: string;
  total: number;
  success: number;
  failed: number;
  cancelled: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  unknownUsage: number;
};

type AiCallRow = {
  id: string;
  createdAt: string;
  scene: string;
  agentId?: string | null;
  agentName: string;
  status: 'success' | 'error' | 'cancelled';
  modelCode: string;
  modelName?: string;
  inputTokens: number;
  outputTokens: number;
  usageSource: 'reported' | 'unavailable';
  durationMs: number;
  errorMsg?: string;
  bookId?: string | null;
  chapterId?: number | null;
};

type TokenStats = {
  stats: AiCallStat;
  agentStats: AiAgentStat[];
  records: AiCallRow[];
  agents: { id: string; name: string }[];
  scenes: string[];
  models: { code: string; name: string }[];
  filters: {
    agent: string;
    scene: string;
    status: string;
    model: string;
    from: string;
    to: string;
  };
};

type Overview = {
  works: number;
  shelfBooks: number;
  chapters: number;
  compressedChapters: number;
  writingEvents: number;
  aiSettingsConfigured: boolean;
  dbSizeLabel: string;
};

type NavItem = {
  id: SectionId;
  label: string;
  description: string;
};

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: '常规',
    items: [
      { id: 'overview', label: '总览', description: '本机数据与快捷入口' },
      { id: 'writing', label: '写作体验', description: '段落与码字计划' },
      { id: 'appearance', label: '外观主题', description: '字体、字号与行距' },
      { id: 'listening', label: '听书与朗读', description: '系统语音与自动下一章' },
    ],
  },
  {
    title: 'AI 设置',
    items: [
      { id: 'model', label: '默认智能体', description: '问答默认使用的智能体' },
      { id: 'tokens', label: 'Token 统计', description: '调用记录与用量' },
    ],
  },
  {
    title: '存储',
    items: [{ id: 'storage', label: '存储空间', description: '本地数据库占用' }],
  },
] as const;

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-transparent px-3 py-2 text-xs outline-none focus:border-zinc-400 dark:border-zinc-800';

function InfoRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex items-center justify-between border-b border-zinc-100 py-2.5 text-xs last:border-0 dark:border-zinc-900">
      <span className="text-zinc-400">{label}</span>
      <strong className="font-medium text-zinc-700 dark:text-zinc-300">{value}</strong>
    </div>
  );
}

export function SettingsPanel({
  settings,
  presets,
  agents,
  defaultAgentId,
  mcpStatus,
  overview,
  tokenStats,
}: {
  settings: {
    api?: 'auto' | 'openai-completions' | 'anthropic-messages' | 'ollama-native';
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    contextBudget: number;
    maxOutputTokens: number;
    taskThinking: boolean;
  };
  presets: Preset[];
  agents: DiscussionAgent[];
  defaultAgentId: string;
  mcpStatus: McpStatus;
  overview: Overview;
  tokenStats: TokenStats;
}) {
  const [active, setActive] = useState<SectionId>('overview');

  const title =
    NAV_GROUPS.flatMap((group) => group.items).find((item) => item.id === active)?.label ?? '总览';

  return (
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav className="home-card h-fit p-2">
        {NAV_GROUPS.map((group, index) => (
          <div key={group.title} className={index ? 'mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800' : ''}>
            <p className="px-3 pb-1 pt-1 text-[10px] font-medium tracking-wider text-zinc-400">
              {group.title}
            </p>
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActive(item.id)}
                className={`flex w-full flex-col rounded-lg px-3 py-2.5 text-left transition-colors ${
                  active === item.id
                    ? 'bg-zinc-100 dark:bg-zinc-900'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
                }`}
              >
                <span className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                  {item.label}
                </span>
                <span className="mt-0.5 text-[11px] text-zinc-400">{item.description}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      <section className="home-card p-5 sm:p-6">
        <h2 className="home-serif mb-5 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
          {title}
        </h2>

        {active === 'overview' && (
          <div className="flex flex-col gap-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400">默认模型</p>
                <p className="mt-2 truncate text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {settings.model}
                </p>
                <button
                  type="button"
                  onClick={() => setActive('model')}
                  className="mt-3 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  管理模型 →
                </button>
              </div>
              <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400">本地数据库</p>
                <p className="mt-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {overview.dbSizeLabel}
                </p>
                <button
                  type="button"
                  onClick={() => setActive('storage')}
                  className="mt-3 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  查看存储 →
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 px-4 py-2 dark:border-zinc-800">
              <InfoRow label="我的作品" value={overview.works} />
              <InfoRow label="书架资料" value={overview.shelfBooks} />
              <InfoRow label="章节总数" value={overview.chapters} />
              <InfoRow label="已压缩章节" value={overview.compressedChapters} />
              <InfoRow label="写作事件" value={overview.writingEvents} />
              <InfoRow label="模型配置" value={overview.aiSettingsConfigured ? '已配置' : '未配置'} />
            </div>

            <div className="flex flex-wrap gap-2">
              <Link href="/books" className="home-top-link">我的作品</Link>
              <Link href="/shelf" className="home-top-link">我的书架</Link>
              <Link href="/stats" className="home-top-link">码字统计</Link>
            </div>
          </div>
        )}

        {active === 'writing' && (
          <div className="flex flex-col gap-6">
            <WritingPreferencesForm section="writing" />
            <div className="rounded-xl border border-zinc-200 px-4 py-2 dark:border-zinc-800">
              <InfoRow label="每日码字目标" value="在码字统计页设置" />
              <InfoRow label="字数口径" value="不含空白字符，包含标点" />
            </div>
            <div>
              <Link href="/stats" className="home-top-link">打开码字统计</Link>
            </div>
          </div>
        )}

        {active === 'appearance' && <WritingPreferencesForm section="appearance" />}

        {active === 'listening' && <ReadAloudSettings />}

        {active === 'model' && (
          <div className="flex flex-col gap-4">
            <form action={setDefaultAgentAction} className="home-card flex flex-col gap-2 p-4">
              <div className="text-xs font-medium text-zinc-700 dark:text-zinc-200">
                默认智能体
              </div>
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                普通问答和内部任务会使用这个智能体的模型配置。
              </p>
              <div className="flex flex-wrap gap-2">
                <select
                  name="agentId"
                  defaultValue={defaultAgentId}
                  className="min-w-64 rounded-lg border border-zinc-200 bg-transparent px-3 py-2 text-xs outline-none focus:border-zinc-400 dark:border-zinc-800"
                >
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} · {agent.model}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
                >
                  设为默认
                </button>
              </div>
            </form>

            <AiSettingsForm {...settings} presets={presets} />
            <div className="home-card p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-medium">MCP 服务状态</h3>
                <span className="text-[11px] text-zinc-400">
                  已配置 {mcpStatus.configured} 个
                </span>
              </div>
              {mcpStatus.servers.length === 0 && mcpStatus.diagnostics.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  未配置 MCP 服务。设置环境变量 CHAPTERMEM_MCP_SERVERS 后可自动发现知识库工具。
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {mcpStatus.servers.map((server) => (
                    <div
                      key={server.id}
                      className="flex items-center justify-between rounded-lg border border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800"
                    >
                      <span className="font-medium">{server.name}</span>
                      <span className="text-zinc-500 dark:text-zinc-400">
                        {server.ok
                          ? `${server.tools} 工具 · ${server.resources} 资源 · ${server.prompts} 提示词${server.stale ? ' · 缓存' : ''}`
                          : `失败：${server.error ?? '未知错误'}`}
                      </span>
                    </div>
                  ))}
                  {mcpStatus.diagnostics.map((diagnostic, index) => (
                    <p key={`${diagnostic.id}-${index}`} className="text-xs text-red-500">
                      {diagnostic.id}：{diagnostic.message}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {active === 'tokens' && (
          <div className="flex flex-col gap-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400">总次数</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{tokenStats.stats.total}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 p-3 dark:border-emerald-900">
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">成功</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{tokenStats.stats.success}</p>
              </div>
              <div className="rounded-xl border border-red-200 p-3 dark:border-red-900">
                <p className="text-[11px] text-red-600 dark:text-red-400">失败</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{tokenStats.stats.failed}</p>
              </div>
              <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400">Token 总量</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{tokenStats.stats.totalTokens}</p>
              </div>
              <div className="rounded-xl border border-amber-200 p-3 dark:border-amber-900">
                <p className="text-[11px] text-amber-600 dark:text-amber-400">未获取用量</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{tokenStats.stats.unknownUsage}</p>
              </div>
            </div>

            <div className="rounded-xl bg-zinc-50 p-3 text-[11px] text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
              输入 {tokenStats.stats.inputTokens} · 输出 {tokenStats.stats.outputTokens} · 取消 {tokenStats.stats.cancelled}
            </div>

            <form action="/settings" method="get" className="grid gap-2 sm:grid-cols-6">
              <input type="hidden" name="section" value="tokens" />
              <select name="agent" defaultValue={tokenStats.filters.agent} className={inputClass}>
                <option value="all">全部智能体</option>
                {tokenStats.agents.map((agent) => (
                  <option key={agent.id || agent.name} value={agent.id || agent.name}>
                    {agent.name}
                  </option>
                ))}
              </select>
              <select name="scene" defaultValue={tokenStats.filters.scene} className={inputClass}>
                <option value="all">全部场景</option>
                {tokenStats.scenes.map((scene) => (
                  <option key={scene} value={scene}>{scene}</option>
                ))}
              </select>
              <select name="status" defaultValue={tokenStats.filters.status} className={inputClass}>
                <option value="all">全部状态</option>
                <option value="success">成功</option>
                <option value="error">失败</option>
                <option value="cancelled">取消</option>
              </select>
              <select name="model" defaultValue={tokenStats.filters.model} className={inputClass}>
                <option value="all">全部模型</option>
                {tokenStats.models.map((model) => (
                  <option key={model.code} value={model.code}>{model.name}</option>
                ))}
              </select>
              <input name="from" type="date" defaultValue={tokenStats.filters.from} className={inputClass} />
              <button
                type="submit"
                className="rounded-lg bg-zinc-900 px-3 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
              >
                筛选
              </button>
            </form>

            <div>
              <p className="mb-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">按智能体汇总</p>
              {tokenStats.agentStats.length === 0 ? (
                <p className="rounded-xl border border-zinc-200 py-6 text-center text-xs text-zinc-400 dark:border-zinc-800">
                  还没有智能体调用记录
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <table className="w-full text-left text-xs">
                    <thead className="text-[10px] text-zinc-400">
                      <tr className="border-b border-zinc-200 dark:border-zinc-800">
                        <th className="px-3 py-2 font-normal">智能体</th>
                        <th className="px-3 py-2 text-right font-normal">调用</th>
                        <th className="px-3 py-2 text-right font-normal">成功</th>
                        <th className="px-3 py-2 text-right font-normal">失败</th>
                        <th className="px-3 py-2 text-right font-normal">输入</th>
                        <th className="px-3 py-2 text-right font-normal">输出</th>
                        <th className="px-3 py-2 text-right font-normal">总 Token</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tokenStats.agentStats.map((agent) => (
                        <tr key={agent.agentId || agent.agentName} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                          <td className="px-3 py-2.5 font-medium text-zinc-700 dark:text-zinc-300">
                            {agent.agentName}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{agent.total}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{agent.success}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-red-600 dark:text-red-400">{agent.failed}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{agent.inputTokens}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{agent.outputTokens}</td>
                          <td className="px-3 py-2.5 text-right font-medium tabular-nums">{agent.totalTokens}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {tokenStats.records.length === 0 ? (
              <p className="py-10 text-center text-xs text-zinc-400">还没有 AI 调用记录</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] text-zinc-400">
                    <tr className="border-b border-zinc-200 dark:border-zinc-800">
                      <th className="py-2 font-normal">时间 / 智能体</th>
                      <th className="py-2 font-normal">模型</th>
                      <th className="py-2 font-normal">状态</th>
                      <th className="py-2 text-right font-normal">输入</th>
                      <th className="py-2 text-right font-normal">输出</th>
                      <th className="py-2 text-right font-normal">耗时</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tokenStats.records.map((record) => (
                      <tr key={record.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                        <td className="py-2.5">
                          <p className="text-zinc-700 dark:text-zinc-300">
                            {record.agentName || '未指定智能体'}
                          </p>
                          <p className="mt-0.5 text-[10px] text-zinc-400">
                            {new Date(record.createdAt).toLocaleString('zh-CN')} · {record.scene}
                          </p>
                        </td>
                        <td className="py-2.5 text-zinc-500">{record.modelCode}</td>
                        <td className="py-2.5">
                          <span
                            className={
                              record.status === 'success'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : record.status === 'error'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-zinc-400'
                            }
                          >
                            {record.status === 'success' ? '成功' : record.status === 'error' ? '失败' : '取消'}
                          </span>
                          {record.usageSource === 'unavailable' && (
                            <span className="ml-1 text-[10px] text-amber-600">未获取</span>
                          )}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">{record.inputTokens}</td>
                        <td className="py-2.5 text-right tabular-nums">{record.outputTokens}</td>
                        <td className="py-2.5 text-right tabular-nums text-zinc-400">
                          {(record.durationMs / 1000).toFixed(1)}s
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {active === 'storage' && (
          <div className="flex flex-col gap-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400">数据库占用</p>
                <p className="mt-2 text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                  {overview.dbSizeLabel}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400">存储位置</p>
                <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">本机 SQLite</p>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 px-4 py-2 dark:border-zinc-800">
              <InfoRow label="作品" value={overview.works} />
              <InfoRow label="书架资料" value={overview.shelfBooks} />
              <InfoRow label="章节" value={overview.chapters} />
              <InfoRow label="浓缩正文" value={overview.compressedChapters} />
              <InfoRow label="写作事件" value={overview.writingEvents} />
            </div>

            <p className="text-xs leading-6 text-zinc-400">
              所有正文、模型配置和写作统计都保存在本机。当前还没有自动备份功能，重要数据请定期自行备份。
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
