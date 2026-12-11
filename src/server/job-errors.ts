import { getDb, nowIso } from './db.ts';

/** 作业类型：解析、压缩，以后新增的作业沿用同一张表 */
export type JobType = 'parse' | 'compress';

export interface JobErrorInput {
  jobType: JobType;
  /** 具体作业 ID，解析这类没有作业 ID 时可为空 */
  jobId?: string | null;
  bookId?: string | null;
  /** 章节序号（解析为文件位置，压缩为章节 idx） */
  idx?: number | null;
  /** 错误分类，便于筛选：number-gap / period-ending / content-blocked ... */
  code: string;
  message: string;
  /** 附加信息（JSON 序列化后存），例如期望编号、原文片段 */
  detail?: unknown;
}

export interface JobErrorRow {
  id: number;
  jobType: JobType;
  jobId: string | null;
  bookId: string | null;
  idx: number | null;
  code: string;
  message: string;
  detail: unknown;
  createdAt: string;
}

let ensured = false;

export function ensureJobErrorsTable(): void {
  if (ensured) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS job_errors (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      job_type   TEXT NOT NULL,
      job_id     TEXT,
      book_id    TEXT,
      idx        INTEGER,
      code       TEXT NOT NULL,
      message    TEXT NOT NULL,
      detail     TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_job_errors_book ON job_errors (book_id, job_type);
    CREATE INDEX IF NOT EXISTS idx_job_errors_job  ON job_errors (job_id);
  `);
  ensured = true;
}

function toRow(r: Record<string, unknown>): JobErrorRow {
  let detail: unknown = null;
  if (r.detail) {
    try {
      detail = JSON.parse(String(r.detail));
    } catch {
      detail = String(r.detail);
    }
  }

  return {
    id: Number(r.id),
    jobType: String(r.job_type) as JobType,
    jobId: r.job_id === null ? null : String(r.job_id),
    bookId: r.book_id === null ? null : String(r.book_id),
    idx: r.idx === null ? null : Number(r.idx),
    code: String(r.code),
    message: String(r.message),
    detail,
    createdAt: String(r.created_at),
  };
}

export function recordJobError(input: JobErrorInput): void {
  ensureJobErrorsTable();
  getDb()
    .prepare(
      `INSERT INTO job_errors (job_type, job_id, book_id, idx, code, message, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.jobType,
      input.jobId ?? null,
      input.bookId ?? null,
      input.idx ?? null,
      input.code,
      input.message.slice(0, 1000),
      input.detail === undefined ? null : JSON.stringify(input.detail),
      nowIso(),
    );
}

/** 按书查询（可限定作业类型） */
export async function listJobErrors(
  bookId: string,
  jobType?: JobType,
): Promise<JobErrorRow[]> {
  ensureJobErrorsTable();
  const rows = getDb()
    .prepare(
      `SELECT * FROM job_errors
        WHERE book_id = ? ${jobType ? 'AND job_type = ?' : ''}
        ORDER BY idx ASC, id ASC`,
    )
    .all(...(jobType ? [bookId, jobType] : [bookId])) as Record<string, unknown>[];
  return rows.map(toRow);
}

/** 按作业查询（批量压缩这类有 job_id 的场景） */
export async function listJobErrorsByJob(jobId: string): Promise<JobErrorRow[]> {
  ensureJobErrorsTable();
  const rows = getDb()
    .prepare('SELECT * FROM job_errors WHERE job_id = ? ORDER BY idx ASC, id ASC')
    .all(jobId) as Record<string, unknown>[];
  return rows.map(toRow);
}

/** 用新结果整体替换某书某类错误（解析告警重算时用） */
export function replaceJobErrors(
  bookId: string,
  jobType: JobType,
  items: JobErrorInput[],
): void {
  ensureJobErrorsTable();
  const db = getDb();

  db.prepare('DELETE FROM job_errors WHERE book_id = ? AND job_type = ?').run(bookId, jobType);

  const insert = db.prepare(
    `INSERT INTO job_errors (job_type, job_id, book_id, idx, code, message, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const now = nowIso();
  for (const item of items) {
    insert.run(
      jobType,
      item.jobId ?? null,
      bookId,
      item.idx ?? null,
      item.code,
      item.message.slice(0, 1000),
      item.detail === undefined ? null : JSON.stringify(item.detail),
      now,
    );
  }
}
