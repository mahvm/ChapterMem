import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { formatCompressionText } from './compression-format.ts';
import { buildFullChapterTitle, type ChapterKind } from './parse/chapter-title.ts';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = process.env.CHAPTERMEM_DB ?? path.join(DATA_DIR, 'chaptermem.db');

const BOOKS_TABLE = `
CREATE TABLE IF NOT EXISTS books (
  id             TEXT PRIMARY KEY CHECK (length(id) = 16),
  book_type      TEXT NOT NULL DEFAULT 'shelf'
                 CHECK (book_type IN ('work','shelf')),
  name           TEXT NOT NULL,
  author         TEXT,
  name_source    TEXT NOT NULL CHECK (name_source IN ('text', 'filename')),
  name_from_file TEXT NOT NULL,
  source_file    TEXT NOT NULL,
  total_chapters INTEGER NOT NULL DEFAULT 0,
  total_chars    INTEGER NOT NULL DEFAULT 0,
  total_volumes  INTEGER NOT NULL DEFAULT 0,
  volumes_json   TEXT,
  warnings_count INTEGER NOT NULL DEFAULT 0,
  warnings_json  TEXT,
  front_matter   TEXT,
  -- 章节浓缩的默认比例区间：上限必须大于下限
  compression_ratio_max REAL NOT NULL DEFAULT 0.4,
  compression_ratio_min REAL NOT NULL DEFAULT 0.1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK (compression_ratio_max > compression_ratio_min)
);`;

const CHAPTERS_TABLE = `
CREATE TABLE IF NOT EXISTS chapters (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id           TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx               INTEGER NOT NULL,
  volume_idx        INTEGER,
  kind              TEXT NOT NULL CHECK (kind IN ('chapter', '番外', '序章', '楔子', '尾声')),
  title             TEXT NOT NULL DEFAULT '',
  body              TEXT NOT NULL,
  body_compressed   TEXT,
  compression_ratio REAL NOT NULL DEFAULT 1.0,
  -- 生成该压缩文本时使用的约束与模型，便于回溯与批量重压
  compression_ratio_max REAL NOT NULL DEFAULT 0.4,
  compression_ratio_min REAL NOT NULL DEFAULT 0.1,
  compression_model     TEXT,
  compression_thinking  INTEGER NOT NULL DEFAULT 0,
  compression_agent_id   TEXT,
  compression_agent_name TEXT,
  chars             INTEGER NOT NULL DEFAULT 0,
  revision          INTEGER NOT NULL DEFAULT 0,
  workflow_status   TEXT NOT NULL DEFAULT 'draft'
                    CHECK (workflow_status IN ('draft','writing','review','done')),
  gap_expected      INTEGER,
  UNIQUE (book_id, idx),
  -- 压缩正文为空时，压缩率必须是 100%，防止写入不一致
  CHECK (body_compressed IS NOT NULL OR compression_ratio = 1.0)
);`;

const APP_META_TABLE = `
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);`;

const CHAPTER_VERSIONS_TABLE = `
CREATE TABLE IF NOT EXISTS chapter_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id     TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx         INTEGER NOT NULL,
  revision    INTEGER NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  body_compressed TEXT,
  chars       INTEGER NOT NULL,
  field       TEXT NOT NULL DEFAULT 'body',
  source      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);`;

const CHAPTER_VERSIONS_INDEX = `
CREATE INDEX IF NOT EXISTS idx_chapter_versions_lookup
  ON chapter_versions (book_id, idx, revision DESC);
`;

const INDEXES = '';

const COMPRESSION_PARAGRAPHS_MIGRATION = 'compression_sentence_paragraphs_v1';
const CHAPTER_TITLES_MIGRATION = 'chapter_full_titles_drop_number_v1';

function migrateCompressedParagraphs(db: DatabaseSync): void {
  const done = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get(COMPRESSION_PARAGRAPHS_MIGRATION) as { value: string } | undefined;
  if (done) return;

  const rows = db
    .prepare('SELECT id, body_compressed FROM chapters WHERE body_compressed IS NOT NULL')
    .all() as { id: number; body_compressed: string }[];

  const update = db.prepare('UPDATE chapters SET body_compressed = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of rows) {
      const formatted = formatCompressionText(String(row.body_compressed));
      if (formatted !== row.body_compressed) update.run(formatted, row.id);
    }
    db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
      COMPRESSION_PARAGRAPHS_MIGRATION,
      new Date().toISOString(),
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function migrateChapterTitlesAndDropNumber(db: DatabaseSync): void {
  const done = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get(CHAPTER_TITLES_MIGRATION) as { value: string } | undefined;
  if (done) return;

  const columns = db.prepare('PRAGMA table_info(chapters)').all() as { name: string }[];
  const hasNumber = columns.some((column) => column.name === 'number');

  if (hasNumber) {
    const rows = db
      .prepare('SELECT id, idx, kind, number, title FROM chapters')
      .all() as {
      id: number;
      idx: number;
      kind: string;
      number: number | null;
      title: string;
    }[];
    const update = db.prepare('UPDATE chapters SET title = ? WHERE id = ?');

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        const kind = (row.kind in {
          chapter: 1,
          番外: 1,
          序章: 1,
          楔子: 1,
          尾声: 1,
        }
          ? row.kind
          : 'chapter') as ChapterKind;
        const ordinal = row.number ?? Number(row.idx);
        const fullTitle = buildFullChapterTitle(String(row.title ?? ''), ordinal, kind);
        if (fullTitle !== row.title) update.run(fullTitle, row.id);
      }

      db.exec('DROP INDEX IF EXISTS idx_chapters_book_number');
      db.exec('ALTER TABLE chapters DROP COLUMN number');
      db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
        CHAPTER_TITLES_MIGRATION,
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return;
  }

  db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
    CHAPTER_TITLES_MIGRATION,
    new Date().toISOString(),
  );
}

/** 幂等补列，用于升级已存在的数据库 */
function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

/**
 * 旧版 chapters 表带 label 列、kind 只有 chapter/extra 两值。
 * 新版本删掉了 label（由 number 派生显示），kind 扩展成「chapter + 番外/序章/楔子/尾声」。
 * 这里做一次结构重建，把旧数据迁移过来。
 */
function migrateChaptersTable(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(chapters)').all() as { name: string }[];
  if (columns.length === 0) return;
  if (!columns.some((c) => c.name === 'label')) return;

  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    const oldRows = db
      .prepare(
        'SELECT id, book_id, idx, volume_idx, number, label, title, body, body_compressed, compression_ratio, chars, gap_expected FROM chapters',
      )
      .all() as {
      id: number;
      book_id: string;
      idx: number;
      volume_idx: number | null;
      number: number | null;
      label: string;
      title: string;
      body: string;
      body_compressed: string | null;
      compression_ratio: number;
      chars: number;
      gap_expected: number | null;
    }[];

    db.exec('ALTER TABLE chapters RENAME TO chapters_old');
    db.exec(CHAPTERS_TABLE);
    db.exec('DROP INDEX IF EXISTS idx_chapters_book_number');

    const insert = db.prepare(`
      INSERT INTO chapters
        (id, book_id, idx, volume_idx, kind, title, body,
         body_compressed, compression_ratio, chars, gap_expected)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const row of oldRows) {
      const kind = (row.label.startsWith('番外')
        ? '番外'
        : row.label.startsWith('序章')
          ? '序章'
          : row.label.startsWith('楔子')
            ? '楔子'
            : row.label.startsWith('尾声')
              ? '尾声'
              : 'chapter') as ChapterKind;
      const fullTitle = buildFullChapterTitle(
        String(row.title ?? ''),
        row.number ?? Number(row.idx),
        kind,
      );
      insert.run(
        row.id,
        row.book_id,
        row.idx,
        row.volume_idx,
        kind,
        fullTitle,
        row.body,
        row.body_compressed,
        row.compression_ratio,
        row.chars,
        row.gap_expected,
      );
    }

    db.exec('DROP TABLE chapters_old');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  db.exec('PRAGMA foreign_keys = ON');
}

declare global {
  // eslint-disable-next-line no-var
  var __chaptermemDb: DatabaseSync | undefined;
}

/** 单例连接，dev 热更新时复用同一个 DatabaseSync */
export function getDb(): DatabaseSync {
  if (globalThis.__chaptermemDb) return globalThis.__chaptermemDb;

  if (process.env.CHAPTERMEM_NO_DB === '1') {
    throw new Error('子进程不允许访问数据库');
  }

  mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(BOOKS_TABLE);
  ensureColumn(db, 'books', 'author', 'TEXT');
  // 老库补列（ALTER 加不了 CHECK，上限大于下限由应用层保证）
  ensureColumn(db, 'books', 'compression_ratio_max', 'REAL NOT NULL DEFAULT 0.4');
  ensureColumn(db, 'books', 'compression_ratio_min', 'REAL NOT NULL DEFAULT 0.1');

  db.exec(CHAPTERS_TABLE);
  migrateChaptersTable(db);

  ensureColumn(
    db,
    'books',
    'book_type',
    "TEXT NOT NULL DEFAULT 'shelf' CHECK (book_type IN ('work','shelf'))",
  );
  db.prepare("UPDATE books SET book_type = 'work' WHERE source_file = 'manual'").run();

  // 老库补列：草稿版本、工作流状态与压缩元信息
  ensureColumn(db, 'chapters', 'revision', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(
    db,
    'chapters',
    'workflow_status',
    "TEXT NOT NULL DEFAULT 'draft' CHECK (workflow_status IN ('draft','writing','review','done'))",
  );
  ensureColumn(db, 'chapters', 'compression_ratio_max', 'REAL NOT NULL DEFAULT 0.4');
  ensureColumn(db, 'chapters', 'compression_ratio_min', 'REAL NOT NULL DEFAULT 0.1');
  ensureColumn(db, 'chapters', 'compression_model', 'TEXT');
  ensureColumn(db, 'chapters', 'compression_thinking', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapters', 'compression_agent_id', 'TEXT');
  ensureColumn(db, 'chapters', 'compression_agent_name', 'TEXT');

  db.exec(APP_META_TABLE);
  db.exec(CHAPTER_VERSIONS_TABLE);
  ensureColumn(db, 'chapter_versions', 'body_compressed', 'TEXT');
  ensureColumn(db, 'chapter_versions', 'field', "TEXT NOT NULL DEFAULT 'body'");
  db.exec(CHAPTER_VERSIONS_INDEX);
  migrateChapterTitlesAndDropNumber(db);
  migrateCompressedParagraphs(db);
  db.exec(INDEXES);

  globalThis.__chaptermemDb = db;
  return db;
}

/**
 * 统一的事务包装：BEGIN IMMEDIATE 一开始就拿到写锁。
 * 用默认的 BEGIN（deferred）时，事务先读后写会在升级锁的一刻可能拿到 SQLITE_BUSY，
 * 而 IMMEDIATE 在事务开始就排队，多进程（服务 + 命令行脚本）写入时更稳。
 * 注意：不支持嵌套，函数内部不要再调用它。
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
