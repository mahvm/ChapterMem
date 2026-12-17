'use client';

import { useEffect, useState } from 'react';
import {
  DEFAULT_READ_ALOUD_PREFERENCES,
  loadReadAloudPreferences,
  saveReadAloudPreferences,
  type ReadAloudPreferences,
} from '../books/[id]/chapters/[index]/read-aloud-preferences';

const inputClass =
  'rounded-lg border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-zinc-400 dark:border-zinc-800';

export function ReadAloudSettings() {
  const [preferences, setPreferences] = useState<ReadAloudPreferences>(
    DEFAULT_READ_ALOUD_PREFERENCES,
  );
  const [loaded, setLoaded] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setPreferences(loadReadAloudPreferences());
    setLoaded(true);

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const update = () => setVoices(window.speechSynthesis.getVoices());
      update();
      window.speechSynthesis.addEventListener('voiceschanged', update);
      return () => window.speechSynthesis.removeEventListener('voiceschanged', update);
    }
  }, []);

  const update = <K extends keyof ReadAloudPreferences>(
    key: K,
    value: ReadAloudPreferences[K],
  ) => {
    setSaved(false);
    setPreferences((prev) => ({ ...prev, [key]: value }));
  };

  const save = () => {
    saveReadAloudPreferences(preferences);
    setSaved(true);
  };

  const reset = () => {
    setPreferences(DEFAULT_READ_ALOUD_PREFERENCES);
    saveReadAloudPreferences(DEFAULT_READ_ALOUD_PREFERENCES);
    setSaved(false);
  };

  return (
    <div className="flex flex-col gap-5">
      <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <span>
          <span className="block text-sm text-zinc-700 dark:text-zinc-200">自动朗读下一章</span>
          <span className="mt-1 block text-[11px] text-zinc-400">
            读完当前章后，按同一视图继续朗读下一章。
          </span>
        </span>
        <input
          type="checkbox"
          checked={preferences.autoNext}
          onChange={(event) => update('autoNext', event.target.checked)}
          disabled={!loaded}
          className="size-4"
        />
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            语速：{preferences.rate.toFixed(1)}
          </span>
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={preferences.rate}
            onChange={(event) => update('rate', Number(event.target.value))}
            disabled={!loaded}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            音量：{Math.round(preferences.volume * 100)}%
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={preferences.volume}
            onChange={(event) => update('volume', Number(event.target.value))}
            disabled={!loaded}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            音调：{preferences.pitch.toFixed(1)}
          </span>
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={preferences.pitch}
            onChange={(event) => update('pitch', Number(event.target.value))}
            disabled={!loaded}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">系统音色</span>
          <select
            value={preferences.voiceURI ?? ''}
            onChange={(event) => update('voiceURI', event.target.value || null)}
            disabled={!loaded}
            className={inputClass}
          >
            <option value="">自动选择中文音色</option>
            {voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} · {voice.lang}
              </option>
            ))}
          </select>
        </label>
      </div>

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
          使用浏览器自带朗读，不会上传正文，也不产生 API 费用。
        </span>
      </div>

      {saved && <p className="text-xs text-emerald-600 dark:text-emerald-400">偏好已保存</p>}
    </div>
  );
}
