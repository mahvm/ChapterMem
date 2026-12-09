import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = process.env.CHAPTERMEM_DB ?? path.join(DATA_DIR, 'chaptermem.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS books (
  id             TEXT PRIMARY KEY CHECK (length(id) = 16),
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
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chapters (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id           TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx               INTEGER NOT NULL,
  volume_idx        INTEGER,
  number            INTEGER,
  kind              TEXT NOT NULL CHECK (kind IN ('chapter', 'extra')),
  label             TEXT NOT NULL,
  title             TEXT NOT NULL DEFAULT '',
  body              TEXT NOT NULL,
  body_compressed   TEXT,
  compression_ratio REAL NOT NULL DEFAULT 1.0,
  chars             INTEGER NOT NULL DEFAULT 0,
  gap_expected      INTEGER,
  UNIQUE (book_id, idx),
  -- 压缩正文为空时，压缩率必须是 100%，防止写入不一致
  CHECK (body_compressed IS NOT NULL OR compression_ratio = 1.0)
);

CREATE INDEX IF NOT EXISTS idx_chapters_book_number ON chapters (book_id, number);
`;

declare global {
  // eslint-disable-next-line no-var
  var __chaptermemDb: DatabaseSync | undefined;
}

/** 单例连接，dev 热更新时复用同一个 DatabaseSync */
export function getDb(): DatabaseSync {
  if (globalThis.__chaptermemDb) return globalThis.__chaptermemDb;

  mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  // 老库补列：CREATE TABLE IF NOT EXISTS 不会修改已存在的表
  ensureColumn(db, 'books', 'author', 'TEXT');

  globalThis.__chaptermemDb = db;
  return db;
}

/** 幂等补列，用于升级已存在的数据库 */
function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
