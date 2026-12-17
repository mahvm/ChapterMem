import { statSync } from 'node:fs';
import path from 'node:path';
import { getDb } from './db.ts';
import { ensureWritingStatsTable } from './writing-stats.ts';

export interface SettingsOverview {
  works: number;
  shelfBooks: number;
  chapters: number;
  compressedChapters: number;
  writingEvents: number;
  aiSettingsConfigured: boolean;
  dbSize: number;
  dbSizeLabel: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function getSettingsOverview(): Promise<SettingsOverview> {
  ensureWritingStatsTable();
  const db = getDb();
  const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);

  let dbSize = 0;
  try {
    dbSize = statSync(path.join(process.cwd(), 'data', 'chaptermem.db')).size;
  } catch {
    dbSize = 0;
  }

  return {
    works: count("SELECT COUNT(*) n FROM books WHERE book_type = 'work'"),
    shelfBooks: count("SELECT COUNT(*) n FROM books WHERE book_type = 'shelf'"),
    chapters: count('SELECT COUNT(*) n FROM chapters'),
    compressedChapters: count('SELECT COUNT(*) n FROM chapters WHERE body_compressed IS NOT NULL'),
    writingEvents: count('SELECT COUNT(*) n FROM writing_events'),
    aiSettingsConfigured:
      count('SELECT COUNT(*) n FROM ai_settings WHERE id = 1 AND length(model) > 0') > 0,
    dbSize,
    dbSizeLabel: formatBytes(dbSize),
  };
}
