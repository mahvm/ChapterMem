import { getDb, nowIso } from './db.ts';

export type WritingSource = 'manual' | 'ai';

export interface WritingEvent {
  id: number;
  bookId: string;
  idx: number;
  source: WritingSource;
  chars: number;
  note: string | null;
  createdAt: string;
  day: string;
}

export interface WritingDayStat {
  day: string;
  manual: number;
  ai: number;
  total: number;
}

export interface WritingBookStat {
  bookId: string;
  name: string;
  manual: number;
  ai: number;
  total: number;
}

let ensured = false;

function localDay(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function ensureWritingStatsTable(): void {
  if (ensured) return;
  const db = getDb();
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
  ensured = true;
}

/** 只给新建作品记录写作事件；上传的书架资料不记账。 */
export function recordWritingEvent(input: {
  bookId: string;
  idx: number;
  source: WritingSource;
  chars: number;
  note?: string;
}): void {
  if (!Number.isInteger(input.chars) || input.chars <= 0) return;

  const db = getDb();
  ensureWritingStatsTable();
  const isWork = db
    .prepare("SELECT 1 FROM books WHERE id = ? AND book_type = 'work'")
    .get(input.bookId);
  if (!isWork) return;

  const now = nowIso();
  db.prepare(
    `INSERT INTO writing_events
       (book_id, idx, source, chars, note, created_at, day)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.bookId,
    input.idx,
    input.source,
    input.chars,
    input.note ?? null,
    now,
    localDay(),
  );
}

function toEvent(row: Record<string, unknown>): WritingEvent {
  return {
    id: Number(row.id),
    bookId: String(row.book_id),
    idx: Number(row.idx),
    source: row.source === 'ai' ? 'ai' : 'manual',
    chars: Number(row.chars),
    note: row.note === null || row.note === undefined ? null : String(row.note),
    createdAt: String(row.created_at),
    day: String(row.day),
  };
}

export function listWritingEvents(sinceDay: string): WritingEvent[] {
  ensureWritingStatsTable();
  const rows = getDb()
    .prepare(
      `SELECT e.*
         FROM writing_events e
         JOIN books b ON b.id = e.book_id
        WHERE e.day >= ? AND b.book_type = 'work'
        ORDER BY e.day ASC, e.id ASC`,
    )
    .all(sinceDay) as Record<string, unknown>[];
  return rows.map(toEvent);
}

function emptyDay(day: string): WritingDayStat {
  return { day, manual: 0, ai: 0, total: 0 };
}

export function aggregateByDay(events: WritingEvent[]): WritingDayStat[] {
  const map = new Map<string, WritingDayStat>();
  for (const event of events) {
    const stat = map.get(event.day) ?? emptyDay(event.day);
    if (event.source === 'manual') stat.manual += event.chars;
    else stat.ai += event.chars;
    stat.total += event.chars;
    map.set(event.day, stat);
  }
  return [...map.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export function aggregateByBook(
  events: WritingEvent[],
  names: Map<string, string>,
): WritingBookStat[] {
  const map = new Map<string, WritingBookStat>();
  for (const event of events) {
    const stat = map.get(event.bookId) ?? {
      bookId: event.bookId,
      name: names.get(event.bookId) ?? '未命名作品',
      manual: 0,
      ai: 0,
      total: 0,
    };
    if (event.source === 'manual') stat.manual += event.chars;
    else stat.ai += event.chars;
    stat.total += event.chars;
    map.set(event.bookId, stat);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

export function dayOffset(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return localDay(date);
}

export function today(): string {
  return localDay();
}

export interface WritingTargets {
  manualDaily: number;
  aiDaily: number;
}

export function getWritingTargets(): WritingTargets {
  ensureWritingStatsTable();
  const row = getDb()
    .prepare("SELECT manual_daily, ai_daily FROM writing_targets WHERE key = 'default'")
    .get() as { manual_daily: number; ai_daily: number } | undefined;
  return {
    manualDaily: Number(row?.manual_daily ?? 0),
    aiDaily: Number(row?.ai_daily ?? 0),
  };
}

export function saveWritingTargets(targets: WritingTargets): void {
  ensureWritingStatsTable();
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO writing_targets (key, manual_daily, ai_daily, created_at, updated_at)
       VALUES ('default', ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         manual_daily = excluded.manual_daily,
         ai_daily = excluded.ai_daily,
         updated_at = excluded.updated_at`,
    )
    .run(targets.manualDaily, targets.aiDaily, now, now);
}

export interface WritingStatsView {
  todayStat: WritingDayStat;
  trend7: WritingDayStat[];
  trend15: WritingDayStat[];
  trend30: WritingDayStat[];
  month: WritingDayStat[];
  works: WritingBookStat[];
}

/** 一次性取出近 400 天事件并在内存中聚合，数据量很小。 */
export function getWritingStatsView(): WritingStatsView {
  const events = listWritingEvents(dayOffset(400));
  const byDay = aggregateByDay(events);
  const dayMap = new Map(byDay.map((stat) => [stat.day, stat]));
  const todayDay = today();

  const since = (days: number) => {
    const start = dayOffset(days - 1);
    const result: WritingDayStat[] = [];
    for (let i = 0; i < days; i += 1) {
      const date = new Date();
      date.setDate(date.getDate() - (days - 1 - i));
      const day = localDay(date);
      result.push(dayMap.get(day) ?? emptyDay(day));
    }
    return result.filter((stat) => stat.day >= start);
  };

  const monthPrefix = todayDay.slice(0, 7);
  const month = byDay.filter((stat) => stat.day.startsWith(monthPrefix));

  const nameRows = getDb()
    .prepare("SELECT id, name FROM books WHERE book_type = 'work'")
    .all() as { id: string; name: string }[];
  const names = new Map(nameRows.map((row) => [String(row.id), String(row.name)]));

  return {
    todayStat: dayMap.get(todayDay) ?? emptyDay(todayDay),
    trend7: since(7),
    trend15: since(15),
    trend30: since(30),
    month,
    works: aggregateByBook(events, names),
  };
}
