import { getDb, nowIso } from './db.ts';

/** 作业类型：解析、压缩，以后新增的作业沿用同一张表 */
export type JobType = 'parse' | 'compress';

export interface JobErrorInput {
  jobType: JobType;
  /** 具体作业 ID，解析这类没有作业 ID 时可为空 */
  jobId?: string | null;
  /** 关联书籍 ID，必填：任何错误都必须能定位到书 */
  bookId: string;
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
  bookId: string;
  idx: number | null;
  code: string;
  message: string;
  detail: unknown;
  createdAt: string;
}

let ensured = false;

const JOB_ERRORS_DDL = `
  CREATE TABLE job_errors (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    job_type   TEXT NOT NULL CHECK (job_type IN ('parse', 'compress')),
    job_id     TEXT,
    book_id    TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    idx        INTEGER,
    code       TEXT NOT NULL,
    message    TEXT NOT NULL,
    detail     TEXT,
    created_at TEXT NOT NULL
  );
`;

export function ensureJobErrorsTable(): void {
  if (ensured) return;

  const db = getDb();
  const existing = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'job_errors'").get();

  if (existing) {
    const columns = db.prepare('PRAGMA table_info(job_errors)').all() as {
      name: string;
      notnull: number;
    }[];
    const bookIdColumn = columns.find((column) => column.name === 'book_id');

    if (bookIdColumn && bookIdColumn.notnull === 0) {
      // 老表 book_id 可空：先从 job_id 反推，再重建为 NOT NULL + 外键
      db.exec(`
        UPDATE job_errors
           SET book_id = (SELECT book_id FROM compression_jobs WHERE id = job_errors.job_id)
         WHERE book_id IS NULL AND job_id IS NOT NULL;
      `);

      const orphan = db
        .prepare('SELECT COUNT(*) n FROM job_errors WHERE book_id IS NULL')
        .get() as { n: number };
      if (orphan.n > 0) {
        throw new Error(`job_errors 中还有 ${orphan.n} 条记录无法确定 book_id，请先人工处理`);
      }

      db.exec(`
        DROP INDEX IF EXISTS idx_job_errors_book;
        DROP INDEX IF EXISTS idx_job_errors_job;
        ALTER TABLE job_errors RENAME TO job_errors_old;
        ${JOB_ERRORS_DDL}
        INSERT INTO job_errors
          (id, job_type, job_id, book_id, idx, code, message, detail, created_at)
        SELECT id, job_type, job_id, book_id, idx, code, message, detail, created_at
          FROM job_errors_old;
        DROP TABLE job_errors_old;
      `);
    }
  } else {
    db.exec(JOB_ERRORS_DDL);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_job_errors_book ON job_errors (book_id, job_type);
    CREATE INDEX IF NOT EXISTS idx_job_errors_job  ON job_errors (job_id);
  `);

  ensured = true;
}

function assertBookId(bookId: string): string {
  const value = String(bookId ?? '').trim();
  if (!value) throw new Error('job_errors 记录缺少 bookId');
  return value;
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
    bookId: String(r.book_id),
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
      assertBookId(input.bookId),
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
  const targetBookId = assertBookId(bookId);

  for (const item of items) {
    const itemBookId = assertBookId(item.bookId);
    if (itemBookId !== targetBookId) {
      throw new Error(`job_errors 批量写入的 bookId 不一致：${targetBookId} / ${itemBookId}`);
    }

    insert.run(
      jobType,
      item.jobId ?? null,
      itemBookId,
      item.idx ?? null,
      item.code,
      item.message.slice(0, 1000),
      item.detail === undefined ? null : JSON.stringify(item.detail),
      now,
    );
  }
}
