'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AiSettingsForm } from './AiSettingsForm';
import { WritingPreferencesForm } from './WritingPreferencesForm';

type Preset = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
};

type SectionId = 'overview' | 'writing' | 'appearance' | 'model' | 'storage';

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
    ],
  },
  {
    title: 'AI 设置',
    items: [{ id: 'model', label: '模型管理', description: '接口、模型与上下文' }],
  },
  {
    title: '存储',
    items: [{ id: 'storage', label: '存储空间', description: '本地数据库占用' }],
  },
] as const;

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
  overview,
}: {
  settings: {
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    contextBudget: number;
    maxOutputTokens: number;
    taskThinking: boolean;
  };
  presets: Preset[];
  overview: Overview;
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

        {active === 'model' && <AiSettingsForm {...settings} presets={presets} />}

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
