import { getDb, nowIso } from './db.ts';

export interface ChapterCompression {
  chapterId: number;
  bookId: string;
  idx: number;
  content: string;
  chars: number;
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

let ensured = false;

function ensureTable(): void {
  if (ensured) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS chapter_compressions (
      chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
      book_id    TEXT NOT NULL,
      idx        INTEGER NOT NULL,
      content    TEXT NOT NULL,
      chars      INTEGER NOT NULL,
      model      TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_compressions_book
      ON chapter_compressions (book_id, idx);
  `);
  ensured = true;
}

function toRecord(r: Record<string, unknown>): ChapterCompression {
  return {
    chapterId: Number(r.chapter_id),
    bookId: String(r.book_id),
    idx: Number(r.idx),
    content: String(r.content),
    chars: Number(r.chars),
    model: r.model === null ? null : String(r.model),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function getCompression(
  bookId: string,
  idx: number,
): Promise<ChapterCompression | null> {
  ensureTable();
  const row = getDb()
    .prepare('SELECT * FROM chapter_compressions WHERE book_id = ? AND idx = ?')
    .get(bookId, idx) as Record<string, unknown> | undefined;
  return row ? toRecord(row) : null;
}

/** 已压缩的章节序号集合，用于目录打标 */
export async function listCompressedIdx(bookId: string): Promise<Set<number>> {
  ensureTable();
  const rows = getDb()
    .prepare('SELECT idx FROM chapter_compressions WHERE book_id = ?')
    .all(bookId) as { idx: number }[];
  return new Set(rows.map((r) => Number(r.idx)));
}

export async function saveCompression(input: {
  bookId: string;
  idx: number;
  content: string;
  model: string | null;
}): Promise<void> {
  ensureTable();
  const now = nowIso();
  const chars = input.content.replace(/\s/g, '').length;

  getDb()
    .prepare(
      `INSERT INTO chapter_compressions
         (chapter_id, book_id, idx, content, chars, model, created_at, updated_at)
       VALUES (
         (SELECT id FROM chapters WHERE book_id = ? AND idx = ?),
         ?, ?, ?, ?, ?, ?, ?
       )
       ON CONFLICT(chapter_id) DO UPDATE SET
         content    = excluded.content,
         chars      = excluded.chars,
         model      = excluded.model,
         updated_at = excluded.updated_at`,
    )
    .run(
      input.bookId,
      input.idx,
      input.bookId,
      input.idx,
      input.content,
      chars,
      input.model,
      now,
      now,
    );
}

export async function deleteCompression(bookId: string, idx: number): Promise<void> {
  ensureTable();
  getDb()
    .prepare('DELETE FROM chapter_compressions WHERE book_id = ? AND idx = ?')
    .run(bookId, idx);
}
