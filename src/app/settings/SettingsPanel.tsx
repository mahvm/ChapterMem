'use client';

import { useState } from 'react';
import { AiSettingsForm } from './AiSettingsForm';
import { WritingPreferencesForm } from './WritingPreferencesForm';

type Preset = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
};

const SECTIONS = [
  { id: 'model', label: '模型设置', description: '接口、模型与上下文' },
  { id: 'writing', label: '写作偏好', description: '字体、行高与段落' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

export function SettingsPanel({
  settings,
  presets,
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
}) {
  const [active, setActive] = useState<SectionId>('model');

  return (
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav className="home-card h-fit p-2">
        {SECTIONS.map((section) => (
          <button
            key={section.id}
            type="button"
            onClick={() => setActive(section.id)}
            className={`flex w-full flex-col rounded-lg px-3 py-2.5 text-left transition-colors ${
              active === section.id
                ? 'bg-zinc-100 dark:bg-zinc-900'
                : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
            }`}
          >
            <span className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
              {section.label}
            </span>
            <span className="mt-0.5 text-[11px] text-zinc-400">{section.description}</span>
          </button>
        ))}
      </nav>

      <section className="home-card p-5 sm:p-6">
        <h2 className="home-serif mb-5 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
          {SECTIONS.find((section) => section.id === active)?.label}
        </h2>

        {active === 'model' ? (
          <AiSettingsForm {...settings} presets={presets} />
        ) : (
          <WritingPreferencesForm />
        )}
      </section>
    </div>
  );
}
