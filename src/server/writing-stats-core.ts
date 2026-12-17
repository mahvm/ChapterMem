import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from './db.ts';
import type { WritingSource, WritingTargets, WritingEventInput } from './writing-stats-types.ts';

function localDay(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function ensureWritingStatsTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS writing_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id    TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      idx        INTEGER NOT NULL,
      source     TEXT NOT NULL CHECK (source IN ('manual','ai')),
      chars      INTEGER NOT NULL CHECK (chars > 0),
      note       TEXT,
      created_at TEXT NOT NULL,
      day        TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_writing_events_lookup
      ON writing_events (day, source);
    CREATE INDEX IF NOT EXISTS idx_writing_events_book
      ON writing_events (book_id, source, day);

    CREATE TABLE IF NOT EXISTS writing_targets (
      key           TEXT PRIMARY KEY,
      manual_daily  INTEGER NOT NULL DEFAULT 0,
      ai_daily      INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );
  `);
}

export function insertWritingEvent(db: DatabaseSync, input: WritingEventInput): void {
  if (!Number.isInteger(input.chars) || input.chars <= 0) return;
  ensureWritingStatsTables(db);

  const isWork = db
    .prepare("SELECT 1 FROM books WHERE id = ? AND book_type = 'work'")
    .get(input.bookId);
  if (!isWork) return;

  db.prepare(
    `INSERT INTO writing_events
       (book_id, idx, source, chars, note, created_at, day)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.bookId,
    input.idx,
    input.source satisfies WritingSource,
    input.chars,
    input.note ?? null,
    nowIso(),
    localDay(),
  );
}

export function saveWritingTargetsCore(db: DatabaseSync, targets: WritingTargets): void {
  ensureWritingStatsTables(db);
  const now = nowIso();
  db.prepare(
    `INSERT INTO writing_targets (key, manual_daily, ai_daily, created_at, updated_at)
     VALUES ('default', ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       manual_daily = excluded.manual_daily,
       ai_daily = excluded.ai_daily,
       updated_at = excluded.updated_at`,
  ).run(targets.manualDaily, targets.aiDaily, now, now);
}
