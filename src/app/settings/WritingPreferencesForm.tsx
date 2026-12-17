'use client';

import { useEffect, useState } from 'react';

type FontPreset = 'default' | 'serif' | 'kai' | 'sans';

type Preferences = {
  indent: boolean;
  paragraphSpacing: boolean;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  font: FontPreset;
};

const STORAGE_KEY = 'chaptermem:writing-typography:v1';

const DEFAULT_PREFERENCES: Preferences = {
  indent: true,
  paragraphSpacing: true,
  fontSize: 17,
  lineHeight: 2,
  contentWidth: 100,
  font: 'default',
};

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-zinc-400 dark:border-zinc-800';

export function WritingPreferencesForm({
  section = 'all',
}: {
  section?: 'writing' | 'appearance' | 'all';
}) {
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const value = JSON.parse(raw) as Partial<Preferences>;
      setPreferences({
        indent: typeof value.indent === 'boolean' ? value.indent : DEFAULT_PREFERENCES.indent,
        paragraphSpacing:
          typeof value.paragraphSpacing === 'boolean'
            ? value.paragraphSpacing
            : DEFAULT_PREFERENCES.paragraphSpacing,
        fontSize:
          typeof value.fontSize === 'number' ? value.fontSize : DEFAULT_PREFERENCES.fontSize,
        lineHeight:
          typeof value.lineHeight === 'number' ? value.lineHeight : DEFAULT_PREFERENCES.lineHeight,
        contentWidth:
          typeof value.contentWidth === 'number'
            ? value.contentWidth
            : DEFAULT_PREFERENCES.contentWidth,
        font:
          value.font === 'serif' || value.font === 'kai' || value.font === 'sans'
            ? value.font
            : 'default',
      });
    } catch {
      // ignore invalid local preference
    } finally {
      setLoaded(true);
    }
  }, []);

  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setSaved(false);
    setPreferences((prev) => ({ ...prev, [key]: value }));
  };

  const save = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    setSaved(true);
  };

  const reset = () => {
    setPreferences(DEFAULT_PREFERENCES);
    localStorage.removeItem(STORAGE_KEY);
    setSaved(false);
  };

  return (
    <div className="flex flex-col gap-5">
      {section !== 'writing' && (
        <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">正文字体</span>
          <select
            value={preferences.font}
            onChange={(event) => update('font', event.target.value as FontPreset)}
            className={inputClass}
            disabled={!loaded}
          >
            <option value="default">默认</option>
            <option value="serif">宋体 / 衬线</option>
            <option value="kai">楷体</option>
            <option value="sans">黑体</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            字号：{preferences.fontSize}px
          </span>
          <input
            type="range"
            min={12}
            max={28}
            value={preferences.fontSize}
            onChange={(event) => update('fontSize', Number(event.target.value))}
            disabled={!loaded}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            行高：{preferences.lineHeight.toFixed(1)}
          </span>
          <input
            type="range"
            min={1.4}
            max={3}
            step={0.1}
            value={preferences.lineHeight}
            onChange={(event) => update('lineHeight', Number(event.target.value))}
            disabled={!loaded}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            正文宽度：{preferences.contentWidth}%
          </span>
          <input
            type="range"
            min={50}
            max={100}
            step={5}
            value={preferences.contentWidth}
            onChange={(event) => update('contentWidth', Number(event.target.value))}
            disabled={!loaded}
          />
        </label>
        </div>
      )}

      {section !== 'appearance' && (
      <div className="flex flex-wrap gap-5">
        <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <input
            type="checkbox"
            checked={preferences.indent}
            onChange={(event) => update('indent', event.target.checked)}
            disabled={!loaded}
            className="size-3.5"
          />
          首行缩进 2 字符
        </label>
        <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <input
            type="checkbox"
            checked={preferences.paragraphSpacing}
            onChange={(event) => update('paragraphSpacing', event.target.checked)}
            disabled={!loaded}
            className="size-3.5"
          />
          段间空行
        </label>
      </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={!loaded}
          className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          保存偏好
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={!loaded}
          className="rounded-lg border border-zinc-200 px-4 py-2 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          恢复默认
        </button>
        <span className="text-[11px] text-zinc-400">
          写作偏好保存在当前浏览器，不影响其他设备。
        </span>
      </div>

      {saved && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400">偏好已保存</p>
      )}
    </div>
  );
}
