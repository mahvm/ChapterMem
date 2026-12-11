import { randomBytes } from 'node:crypto';
import { getDb, nowIso, withTransaction } from './db.ts';
import { runCompression } from './compression-run.ts';
import { listJobErrorsByJob, recordJobError } from './job-errors.ts';
import { classifyCompressionError } from './error-code.ts';

export type JobStatus = 'running' | 'stopping' | 'stopped' | 'done';

export interface CompressionJob {
  id: string;
  bookId: string;
  status: JobStatus;
  total: number;
  done: number;
  failed: number;
  currentIdx: number | null;
  createdAt: string;
  updatedAt: string;
}

let ensured = false;

function ensureTable(): void {
  if (ensured) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS compression_jobs (
      id          TEXT PRIMARY KEY,
      book_id     TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      status      TEXT NOT NULL CHECK (status IN ('running', 'stopping', 'stopped', 'done')),
      total       INTEGER NOT NULL DEFAULT 0,
      done        INTEGER NOT NULL DEFAULT 0,
      failed      INTEGER NOT NULL DEFAULT 0,
      current_idx INTEGER,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_compression_jobs_book
      ON compression_jobs (book_id, status);

  `);
  ensured = true;
}

/** 记录某章失败原因，统一写入 job_errors */
export function recordError(
  bookId: string,
  jobId: string,
  idx: number,
  message: string,
): void {
  ensureTable();
  const chapter = getDb()
    .prepare('SELECT id FROM chapters WHERE book_id = ? AND idx = ?')
    .get(bookId, idx) as { id: number } | undefined;

  recordJobError({
    jobType: 'compress',
    jobId,
    bookId,
    chapterId: chapter?.id ?? null,
    idx,
    code: classifyCompressionError(message),
    message,
    detail: { bookId, chapterId: chapter?.id ?? null, idx, message },
  });
}

export interface JobError {
  id: number;
  idx: number;
  code: string;
  message: string;
  status: 'open' | 'resolved';
  occurrences: number;
  resolution: string | null;
}

export async function listErrors(jobId: string): Promise<JobError[]> {
  ensureTable();
  const rows = await listJobErrorsByJob(jobId);
  return rows
    .filter((r) => r.jobType === 'compress')
    .map((r) => ({
      id: r.id,
      idx: r.idx ?? 0,
      code: r.code,
      message: r.message,
      status: r.status,
      occurrences: r.occurrences,
      resolution: r.resolution,
    }));
}

function toJob(r: Record<string, unknown>): CompressionJob {
  return {
    id: String(r.id),
    bookId: String(r.book_id),
    status: String(r.status) as JobStatus,
    total: Number(r.total),
    done: Number(r.done),
    failed: Number(r.failed),
    currentIdx: r.current_idx === null ? null : Number(r.current_idx),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function getJob(id: string): Promise<CompressionJob | null> {
  ensureTable();
  const row = getDb().prepare('SELECT * FROM compression_jobs WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? toJob(row) : null;
}

/** 该书正在跑的任务（含正在停止的） */
export async function getActiveJob(bookId: string): Promise<CompressionJob | null> {
  ensureTable();
  const row = getDb()
    .prepare(
      `SELECT * FROM compression_jobs
        WHERE book_id = ? AND status IN ('running', 'stopping')
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(bookId) as Record<string, unknown> | undefined;
  return row ? toJob(row) : null;
}

/** 最近一次任务，用于展示「上次压了多少」 */
export async function getLatestJob(bookId: string): Promise<CompressionJob | null> {
  ensureTable();
  const row = getDb()
    .prepare(
      'SELECT * FROM compression_jobs WHERE book_id = ? ORDER BY created_at DESC LIMIT 1',
    )
    .get(bookId) as Record<string, unknown> | undefined;
  return row ? toJob(row) : null;
}

function updateJob(id: string, patch: Partial<Pick<CompressionJob, 'status' | 'done' | 'failed' | 'currentIdx'>>): void {
  const fields: string[] = [];
  const values: unknown[] = [];

  if (patch.status !== undefined) {
    fields.push('status = ?');
    values.push(patch.status);
  }
  if (patch.done !== undefined) {
    fields.push('done = ?');
    values.push(patch.done);
  }
  if (patch.failed !== undefined) {
    fields.push('failed = ?');
    values.push(patch.failed);
  }
  if (patch.currentIdx !== undefined) {
    fields.push('current_idx = ?');
    values.push(patch.currentIdx);
  }
  if (fields.length === 0) return;

  fields.push('updated_at = ?');
  values.push(nowIso());
  values.push(id);

  getDb()
    .prepare(`UPDATE compression_jobs SET ${fields.join(', ')} WHERE id = ?`)
    .run(...(values as never[]));
}

/** 供删除书籍等外部场景确保任务表存在 */
export function ensureCompressionJobsTable(): void {
  ensureTable();
}

/** 待压缩章节数（有正文且尚未压缩） */
export async function countPending(bookId: string): Promise<number> {
  ensureTable();
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) n FROM chapters
        WHERE book_id = ? AND length(trim(body)) > 0 AND body_compressed IS NULL`,
    )
    .get(bookId) as { n: number };
  return Number(row.n);
}

/** 创建任务：只处理有正文、且（默认）尚未压缩的章节 */
export async function createJob(
  bookId: string,
  options: { recompress?: boolean } = {},
): Promise<CompressionJob> {
  ensureTable();
  const db = getDb();

  const total = (
    db
      .prepare(
        `SELECT COUNT(*) n FROM chapters
          WHERE book_id = ? AND length(trim(body)) > 0
            ${options.recompress ? '' : 'AND body_compressed IS NULL'}`,
      )
      .get(bookId) as { n: number }
  ).n;

  const id = randomBytes(8).toString('hex');
  const now = nowIso();

  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO compression_jobs
         (id, book_id, status, total, done, failed, current_idx, created_at, updated_at)
       VALUES (?, ?, 'running', ?, 0, 0, NULL, ?, ?)`,
    ).run(id, bookId, Number(total), now, now);
  });

  return (await getJob(id))!;
}

export async function requestStop(id: string): Promise<void> {
  ensureTable();

  // 进程里没有执行循环（例如服务重启过），直接标成已停止，避免卡在「停止中」
  const status = runningJobs.has(id) ? 'stopping' : 'stopped';

  getDb()
    .prepare(
      `UPDATE compression_jobs SET status = ?, updated_at = ?
        WHERE id = ? AND status IN ('running', 'stopping')`,
    )
    .run(status, nowIso(), id);
}

/** 下一个待处理章节（按 idx 递增，跳过已压缩的） */
function nextChapterIdx(bookId: string, recompress: boolean, afterIdx: number): number | null {
  const row = getDb()
    .prepare(
      `SELECT idx FROM chapters
        WHERE book_id = ? AND idx > ? AND length(trim(body)) > 0
          ${recompress ? '' : 'AND body_compressed IS NULL'}
        ORDER BY idx ASC LIMIT 1`,
    )
    .get(bookId, afterIdx) as { idx: number } | undefined;
  return row ? Number(row.idx) : null;
}

const runningJobs = new Set<string>();

/**
 * 在进程内串行跑任务。
 * 每章压缩完更新一次进度，前端轮询即可看到 xxx/xxx。
 */
export function runJob(jobId: string, recompress: boolean): void {
  if (runningJobs.has(jobId)) return;
  runningJobs.add(jobId);

  void (async () => {
    let done = 0;
    let failed = 0;
    let cursor = 0;

    try {
      while (true) {
        const job = await getJob(jobId);
        if (!job || job.status !== 'running') break;

        const idx = nextChapterIdx(job.bookId, recompress, cursor);
        if (idx === null) {
          updateJob(jobId, { status: 'done', currentIdx: null });
          break;
        }

        cursor = idx;
        updateJob(jobId, { currentIdx: idx });

        try {
          const result = await runCompression(job.bookId, idx);
          if (result?.ok) {
            done += 1;
          } else {
            failed += 1;
            recordError(job.bookId, jobId, idx, result?.error ?? '未知错误');
          }
        } catch (err) {
          failed += 1;
          recordError(job.bookId, jobId, idx, err instanceof Error ? err.message : String(err));
        }

        updateJob(jobId, { done, failed });

        // 用户点了停止：处理完当前章就退出
        const latest = await getJob(jobId);
        if (latest?.status === 'stopping') {
          updateJob(jobId, { status: 'stopped', currentIdx: null });
          break;
        }
      }
    } catch (err) {
      console.error('[compression-job] 任务异常', jobId, err);
      updateJob(jobId, { status: 'stopped', currentIdx: null });
    } finally {
      runningJobs.delete(jobId);
    }
  })();
}
