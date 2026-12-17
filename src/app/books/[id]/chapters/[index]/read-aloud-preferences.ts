export type ReadAloudPreferences = {
  autoNext: boolean;
  rate: number;
  pitch: number;
  volume: number;
  voiceURI: string | null;
};

export const READ_ALOUD_STORAGE_KEY = 'chaptermem:read-aloud:v1';

export const DEFAULT_READ_ALOUD_PREFERENCES: ReadAloudPreferences = {
  autoNext: true,
  rate: 1,
  pitch: 1,
  volume: 1,
  voiceURI: null,
};

export function loadReadAloudPreferences(): ReadAloudPreferences {
  if (typeof window === 'undefined') return DEFAULT_READ_ALOUD_PREFERENCES;
  try {
    const raw = localStorage.getItem(READ_ALOUD_STORAGE_KEY);
    if (!raw) return DEFAULT_READ_ALOUD_PREFERENCES;
    const value = JSON.parse(raw) as Partial<ReadAloudPreferences>;
    return {
      autoNext:
        typeof value.autoNext === 'boolean'
          ? value.autoNext
          : DEFAULT_READ_ALOUD_PREFERENCES.autoNext,
      rate:
        typeof value.rate === 'number' && value.rate >= 0.5 && value.rate <= 2
          ? value.rate
          : DEFAULT_READ_ALOUD_PREFERENCES.rate,
      pitch:
        typeof value.pitch === 'number' && value.pitch >= 0.5 && value.pitch <= 2
          ? value.pitch
          : DEFAULT_READ_ALOUD_PREFERENCES.pitch,
      volume:
        typeof value.volume === 'number' && value.volume >= 0 && value.volume <= 1
          ? value.volume
          : DEFAULT_READ_ALOUD_PREFERENCES.volume,
      voiceURI: typeof value.voiceURI === 'string' ? value.voiceURI : null,
    };
  } catch {
    return DEFAULT_READ_ALOUD_PREFERENCES;
  }
}

export function saveReadAloudPreferences(preferences: ReadAloudPreferences): void {
  localStorage.setItem(READ_ALOUD_STORAGE_KEY, JSON.stringify(preferences));
}

export function splitReadAloudSentences(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/(?<=[。！？!?；;…])\s*|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}
