import { getDb, nowIso } from './db.ts';
import { writeSql } from './db-writer.ts';
import { classifyCompressionError } from './error-code.ts';

/** 作业类型：解析、压缩，以后新增的作业沿用同一张表 */
export type JobType = 'parse' | 'compress';
export type JobErrorStatus = 'open' | 'resolved';

export interface JobErrorInput {
  jobType: JobType;
  /** 具体作业 ID，解析这类没有作业 ID 时可为空 */
  jobId?: string | null;
  /** 关联书籍 ID，必填：任何错误都必须能定位到书 */
  bookId: string;
  /** 关联章节内部 ID，可选；有值时删章会级联删除错误 */
  chapterId?: number | null;
  /** 章节序号（解析为文件位置，压缩为章节 idx） */
  idx?: number | null;
  /** 具体错误码，参与指纹计算；不同错误必须用不同 code */
  code: string;
  message: string;
  /** 附加信息（JSON 序列化后存），例如期望编号、原文片段 */
  detail?: unknown;
}

export interface JobErrorRow {
  id: number;
  fingerprint: string;
  jobType: JobType;
  jobId: string | null;
  bookId: string;
  chapterId: number | null;
  idx: number | null;
  code: string;
  message: string;
  detail: unknown;
  status: JobErrorStatus;
  occurrences: number;
  createdAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolution: string | null;
}

let ensured = false;

const JOB_ERRORS_DDL = `
  CREATE TABLE job_errors (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    fingerprint  TEXT    NOT NULL,
    job_type     TEXT    NOT NULL CHECK (job_type IN ('parse', 'compress')),
    job_id       TEXT,
    book_id      TEXT    NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    chapter_id   INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
    idx          INTEGER,
    code         TEXT    NOT NULL,
    message      TEXT    NOT NULL,
    detail       TEXT,
    status       TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    occurrences  INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT    NOT NULL,
    last_seen_at TEXT    NOT NULL,
    resolved_at  TEXT,
    resolution   TEXT
  );
`;

function hasColumn(columns: { name: string }[], name: string): boolean {
  return columns.some((column) => column.name === name);
}

function buildFingerprint(input: Pick<
  JobErrorInput,
  'jobType' | 'bookId' | 'chapterId' | 'idx' | 'code'
>): string {
  const bookId = assertBookId(input.bookId);
  const location =
    input.chapterId !== null && input.chapterId !== undefined
      ? `c${input.chapterId}`
      : `i${input.idx ?? '-'}`;
  return `${input.jobType}|${bookId}|${location}|${input.code}`;
}

export function ensureJobErrorsTable(): void {
  if (ensured) return;

  const db = getDb();
  const existing = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'job_errors'")
    .get();

  if (!existing) {
    db.exec(JOB_ERRORS_DDL);
    ensured = true;
    return;
  }

  let columns = db.prepare('PRAGMA table_info(job_errors)').all() as {
    name: string;
    notnull: number;
  }[];

  const bookIdColumn = columns.find((column) => column.name === 'book_id');
  const needsBaseRebuild = (bookIdColumn && bookIdColumn.notnull === 0) || !hasColumn(columns, 'chapter_id');

  if (needsBaseRebuild) {
    // 很老的结构：补齐 book_id / chapter_id 后重建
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
      DROP INDEX IF EXISTS idx_job_errors_chapter;
      DROP INDEX IF EXISTS idx_job_errors_open_fp;
      ALTER TABLE job_errors RENAME TO job_errors_old;
      ${JOB_ERRORS_DDL}
    `);

    db.exec(`
      INSERT INTO job_errors
        (id, job_type, job_id, book_id, chapter_id, idx, code, message, detail,
         status, occurrences, created_at, last_seen_at, resolved_at, resolution, fingerprint)
      SELECT e.id, e.job_type, e.job_id, e.book_id,
             CASE WHEN e.job_type = 'compress'
                  THEN (SELECT c.id FROM chapters c
                         WHERE c.book_id = e.book_id AND c.idx = e.idx)
                  ELSE NULL END,
             e.idx, e.code, e.message, e.detail,
             'open', 1, e.created_at, e.created_at, NULL, NULL, ''
        FROM job_errors_old e;
    `);

    db.exec('DROP TABLE job_errors_old;');
    columns = db.prepare('PRAGMA table_info(job_errors)').all() as {
      name: string;
      notnull: number;
    }[];
  }

  // 增量补列（老库升级）
  const newColumns: [string, string][] = [
    ['fingerprint', "TEXT NOT NULL DEFAULT ''"],
    ['status', "TEXT NOT NULL DEFAULT 'open'"],
    ['occurrences', 'INTEGER NOT NULL DEFAULT 1'],
    ['last_seen_at', "TEXT NOT NULL DEFAULT ''"],
    ['resolved_at', 'TEXT'],
    ['resolution', 'TEXT'],
  ];
  for (const [name, ddl] of newColumns) {
    if (!hasColumn(columns, name)) {
      db.exec(`ALTER TABLE job_errors ADD COLUMN ${name} ${ddl}`);
    }
  }

  // 压缩错误的历史 code 太粗，按消息重新归类
  const oldCompress = db
    .prepare("SELECT id, message FROM job_errors WHERE job_type = 'compress' AND code = 'compress-failed'")
    .all() as { id: number; message: string }[];
  const updateCode = db.prepare('UPDATE job_errors SET code = ? WHERE id = ?');
  for (const row of oldCompress) {
    updateCode.run(classifyCompressionError(row.message), row.id);
  }

  // 回填指纹与时间
  const rows = db.prepare('SELECT * FROM job_errors').all() as Record<string, unknown>[];
  const updateFingerprint = db.prepare(
    'UPDATE job_errors SET fingerprint = ?, last_seen_at = ?, status = ?, occurrences = ? WHERE id = ?',
  );
  for (const row of rows) {
    const status = row.status === 'resolved' ? 'resolved' : 'open';
    const fingerprint = buildFingerprint({
      jobType: row.job_type as JobType,
      bookId: String(row.book_id),
      chapterId: row.chapter_id === null ? null : Number(row.chapter_id),
      idx: row.idx === null ? null : Number(row.idx),
      code: String(row.code),
    });
    updateFingerprint.run(
      fingerprint,
      String(row.last_seen_at || row.created_at),
      status,
      Math.max(1, Number(row.occurrences ?? 1)),
      Number(row.id),
    );
  }

  // 同一指纹的未解决记录只留一条：最早的一条保留，其余标记为已解决（历史不删）
  const duplicateGroups = db
    .prepare(
      `SELECT fingerprint FROM job_errors
        WHERE status = 'open'
        GROUP BY fingerprint HAVING COUNT(*) > 1`,
    )
    .all() as { fingerprint: string }[];

  const pickRows = db.prepare(
    'SELECT id, created_at, last_seen_at FROM job_errors WHERE fingerprint = ? AND status = ? ORDER BY id ASC',
  );
  const markMerged = db.prepare(
    `UPDATE job_errors
        SET status = 'resolved', resolved_at = ?, resolution = 'merged'
      WHERE id = ?`,
  );
  const keepRow = db.prepare(
    'UPDATE job_errors SET occurrences = ?, last_seen_at = ? WHERE id = ?',
  );

  for (const group of duplicateGroups) {
    const groupRows = pickRows.all(group.fingerprint, 'open') as {
      id: number;
      created_at: string;
      last_seen_at: string;
    }[];
    const newest = groupRows.reduce(
      (max, row) => (row.last_seen_at > max ? row.last_seen_at : max),
      groupRows[0].last_seen_at,
    );
    keepRow.run(groupRows.length, newest, groupRows[0].id);
    for (const row of groupRows.slice(1)) {
      markMerged.run(nowIso(), row.id);
    }
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_job_errors_book    ON job_errors (book_id, job_type, status);
    CREATE INDEX IF NOT EXISTS idx_job_errors_job     ON job_errors (job_id);
    CREATE INDEX IF NOT EXISTS idx_job_errors_chapter ON job_errors (chapter_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_job_errors_open_fp
      ON job_errors (fingerprint) WHERE status = 'open';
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
    fingerprint: String(r.fingerprint),
    jobType: String(r.job_type) as JobType,
    jobId: r.job_id === null ? null : String(r.job_id),
    bookId: String(r.book_id),
    chapterId: r.chapter_id === null ? null : Number(r.chapter_id),
    idx: r.idx === null ? null : Number(r.idx),
    code: String(r.code),
    message: String(r.message),
    detail,
    status: r.status === 'resolved' ? 'resolved' : 'open',
    occurrences: Math.max(1, Number(r.occurrences ?? 1)),
    createdAt: String(r.created_at),
    lastSeenAt: String(r.last_seen_at ?? r.created_at),
    resolvedAt: r.resolved_at === null ? null : String(r.resolved_at),
    resolution: r.resolution === null ? null : String(r.resolution),
  };
}

/**
 * 记录一条错误。
 * 同一指纹的未解决记录只保留一条：出现次数 +1，更新最新内容，不新增重复行。
 * 如果之前已解决，则新开一条未解决记录，保留历史。
 */
export async function recordJobError(input: JobErrorInput): Promise<void> {
  ensureJobErrorsTable();
  const now = nowIso();
  const fingerprint = buildFingerprint(input);
  const message = input.message.slice(0, 1000);
  const detail = input.detail === undefined ? null : JSON.stringify(input.detail);

  const open = getDb()
    .prepare("SELECT id, occurrences FROM job_errors WHERE fingerprint = ? AND status = 'open'")
    .get(fingerprint) as { id: number; occurrences: number } | undefined;

  if (open) {
    await writeSql(
      `UPDATE job_errors
          SET job_id = ?, chapter_id = ?, idx = ?, code = ?, message = ?, detail = ?,
              occurrences = ?, last_seen_at = ?
        WHERE id = ?`,
      [
        input.jobId ?? null,
        input.chapterId ?? null,
        input.idx ?? null,
        input.code,
        message,
        detail,
        Number(open.occurrences) + 1,
        now,
        open.id,
      ],
    );
    return;
  }

  await writeSql(
    `INSERT INTO job_errors
       (fingerprint, job_type, job_id, book_id, chapter_id, idx, code, message, detail,
        status, occurrences, created_at, last_seen_at, resolved_at, resolution)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, NULL, NULL)`,
    [
      fingerprint,
      input.jobType,
      input.jobId ?? null,
      assertBookId(input.bookId),
      input.chapterId ?? null,
      input.idx ?? null,
      input.code,
      message,
      detail,
      now,
      now,
    ],
  );
}

/** 将当前仍存在但本次结果里没有的错误标记为已解决，历史记录保留 */
export async function markResolvedExcept(
  bookId: string,
  jobType: JobType,
  activeFingerprints: string[],
  resolution: string,
): Promise<void> {
  ensureJobErrorsTable();

  if (activeFingerprints.length === 0) {
    await writeSql(
      `UPDATE job_errors
          SET status = 'resolved', resolved_at = ?, resolution = ?
        WHERE book_id = ? AND job_type = ? AND status = 'open'`,
      [nowIso(), resolution, bookId, jobType],
    );
    return;
  }

  const placeholders = activeFingerprints.map(() => '?').join(',');
  await writeSql(
    `UPDATE job_errors
        SET status = 'resolved', resolved_at = ?, resolution = ?
      WHERE book_id = ? AND job_type = ? AND status = 'open'
        AND fingerprint NOT IN (${placeholders})`,
    [nowIso(), resolution, bookId, jobType, ...activeFingerprints],
  );
}

/** 压缩成功后，把该章未解决的压缩错误标为已解决 */
export async function resolveChapterCompressErrors(
  bookId: string,
  idx: number,
): Promise<void> {
  ensureJobErrorsTable();

  await writeSql(
    `UPDATE job_errors
        SET status = 'resolved', resolved_at = ?, resolution = 'compressed'
      WHERE book_id = ? AND job_type = 'compress' AND status = 'open' AND idx = ?`,
    [nowIso(), bookId, idx],
  );
}

/** 显式删除一条错误记录（用于界面上的删除按钮） */
export async function deleteJobErrorRecord(id: number): Promise<string | null> {
  ensureJobErrorsTable();
  const row = getDb()
    .prepare('SELECT book_id FROM job_errors WHERE id = ?')
    .get(id) as { book_id: string } | undefined;

  if (!row) return null;

  await writeSql('DELETE FROM job_errors WHERE id = ?', [id]);
  return String(row.book_id);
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
        ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, idx ASC, id ASC`,
    )
    .all(...(jobType ? [bookId, jobType] : [bookId])) as Record<string, unknown>[];
  return rows.map(toRow);
}

/** 按作业查询（批量压缩这类有 job_id 的场景） */
export async function listJobErrorsByJob(jobId: string): Promise<JobErrorRow[]> {
  ensureJobErrorsTable();
  const rows = getDb()
    .prepare(
      `SELECT * FROM job_errors WHERE job_id = ?
        ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, idx ASC, id ASC`,
    )
    .all(jobId) as Record<string, unknown>[];
  return rows.map(toRow);
}

/** 用新结果整体替换某书某类错误：未再出现的标为已解决，不删除历史 */
export async function replaceJobErrors(
  bookId: string,
  jobType: JobType,
  items: JobErrorInput[],
): Promise<void> {
  ensureJobErrorsTable();
  const db = getDb();
  const targetBookId = assertBookId(bookId);
  const fingerprints: string[] = [];

  for (const item of items) {
    const itemBookId = assertBookId(item.bookId);
    if (itemBookId !== targetBookId) {
      throw new Error(`job_errors 批量写入的 bookId 不一致：${targetBookId} / ${itemBookId}`);
    }
    fingerprints.push(buildFingerprint(item));
  }

  await markResolvedExcept(targetBookId, jobType, fingerprints, 'recomputed');

  // 历史里已有同指纹但状态为 resolved 时，recordJobError 会新开一条 open
  for (const item of items) {
    await recordJobError(item);
  }
}
