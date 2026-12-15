import { randomBytes } from 'node:crypto';
import { getDb, nowIso, withTransaction } from './db.ts';
import { runCompression } from './compression-run.ts';
import { listJobErrorsByJob, recordJobError } from './job-errors.ts';
import { classifyCompressionError } from './error-code.ts';
import { runWorkerPool } from './worker-pool.ts';

export type JobStatus = 'running' | 'stopping' | 'stopped' | 'done';

export interface CompressionJob {
  id: string;
  bookId: string;
  status: JobStatus;
  total: number;
  done: number;
  failed: number;
  currentIdx: number | null;
  concurrency: number;
  agentIds: string[];
  /** 正在处理的章节序号 */
  activeIdxs: number[];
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
      concurrency INTEGER NOT NULL DEFAULT 3,
      agent_ids_json TEXT NOT NULL DEFAULT '[]',
      active_idxs TEXT,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_compression_jobs_book
      ON compression_jobs (book_id, status);

  `);

  const columns = getDb().prepare('PRAGMA table_info(compression_jobs)').all() as {
    name: string;
  }[];
  if (!columns.some((column) => column.name === 'concurrency')) {
    getDb().exec(
      'ALTER TABLE compression_jobs ADD COLUMN concurrency INTEGER NOT NULL DEFAULT 3',
    );
  }
  if (!columns.some((column) => column.name === 'active_idxs')) {
    getDb().exec('ALTER TABLE compression_jobs ADD COLUMN active_idxs TEXT');
  }
  if (!columns.some((column) => column.name === 'agent_ids_json')) {
    getDb().exec(
      "ALTER TABLE compression_jobs ADD COLUMN agent_ids_json TEXT NOT NULL DEFAULT '[]'",
    );
  }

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

function parseActiveIdxs(raw: unknown): number[] {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value) => Number.isInteger(value)).map(Number)
      : [];
  } catch {
    return [];
  }
}

function parseAgentIds(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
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
    concurrency: Math.max(1, Number(r.concurrency ?? 3)),
    agentIds: parseAgentIds(r.agent_ids_json),
    activeIdxs: parseActiveIdxs(r.active_idxs),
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

function updateJob(
  id: string,
  patch: Partial<
    Pick<CompressionJob, 'status' | 'done' | 'failed' | 'currentIdx' | 'activeIdxs'>
  >,
): void {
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
  if (patch.activeIdxs !== undefined) {
    fields.push('active_idxs = ?');
    values.push(JSON.stringify(patch.activeIdxs));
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
  options: { recompress?: boolean; concurrency?: number; agentIds?: string[] } = {},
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
  const concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency ?? 3)));

  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO compression_jobs
        (id, book_id, status, total, done, failed, current_idx,
         concurrency, agent_ids_json, active_idxs, created_at, updated_at)
      VALUES (?, ?, 'running', ?, 0, 0, NULL, ?, ?, '[]', ?, ?)`,
      ).run(
      id,
      bookId,
      Number(total),
      concurrency,
      JSON.stringify(options.agentIds ?? []),
      now,
      now,
      );
  });

  return (await getJob(id))!;
}

export async function requestStop(id: string): Promise<void> {
  ensureTable();

  // 进程里没有执行循环（例如服务重启过），直接标成已停止，避免卡在「停止中」
  const running = runningJobs.has(id);
  if (running) stopRequests.add(id);

  getDb()
    .prepare(
      `UPDATE compression_jobs SET status = ?, updated_at = ?
        WHERE id = ? AND status IN ('running', 'stopping')`,
    )
    .run(running ? 'stopping' : 'stopped', nowIso(), id);
}

/** 取本次任务要处理的章节序号，按 idx 升序 */
function listChapterIdxs(bookId: string, recompress: boolean): number[] {
  const rows = getDb()
    .prepare(
      `SELECT idx FROM chapters
        WHERE book_id = ? AND length(trim(body)) > 0
          ${recompress ? '' : 'AND body_compressed IS NULL'}
        ORDER BY idx ASC`,
    )
    .all(bookId) as { idx: number }[];
  return rows.map((row) => Number(row.idx));
}

const runningJobs = new Set<string>();
const stopRequests = new Set<string>();

/**
 * 在进程内并发跑章节压缩。
 * 每个 worker 独立处理一章（章内修正仍然串行），完成一章更新一次进度。
 */
export function runJob(jobId: string, recompress: boolean): void {
  if (runningJobs.has(jobId)) return;
  runningJobs.add(jobId);

  void (async () => {
    let done = 0;
    let failed = 0;
    const active = new Set<number>();

    try {
      const job = await getJob(jobId);
      if (!job || job.status !== 'running') return;

      const idxs = listChapterIdxs(job.bookId, recompress);
      const allAgentIds = job.agentIds.length > 0 ? job.agentIds : [];
      if (allAgentIds.length === 0) throw new Error('任务未指定压缩智能体');

      const activeAgentIds = allAgentIds.slice(0, Math.max(1, job.concurrency));
      const tasksByAgent = new Map<string, { id: string; context: number }[]>();
      for (const agentId of activeAgentIds) tasksByAgent.set(agentId, []);
      idxs.forEach((idx, order) => {
        const agentId = activeAgentIds[order % activeAgentIds.length];
        tasksByAgent.get(agentId)!.push({ id: String(idx), context: idx });
      });

      const runAgentTasks = async (
        agentId: string,
        tasks: { id: string; context: number }[],
      ) => {
        await runWorkerPool<number, void>({
          tasks,
          concurrency: 1,
          shouldStop: () => stopRequests.has(jobId),

          run: async (task) => {
            const result = await runCompression(job.bookId, task.context, { agentId });
            if (!result?.ok) throw new Error(result?.error ?? '未知错误');
          },

          onTaskStart: (task) => {
            active.add(task.context);
            updateJob(jobId, {
              activeIdxs: [...active].sort((a, b) => a - b),
              currentIdx: task.context,
            });
          },

          onTaskSuccess: (task) => {
            active.delete(task.context);
            done += 1;
            updateJob(jobId, {
              done,
              failed,
              activeIdxs: [...active].sort((a, b) => a - b),
            });
          },

          onTaskError: (task, error) => {
            active.delete(task.context);
            failed += 1;
            const message = error instanceof Error ? error.message : String(error);
            recordError(job.bookId, jobId, task.context, message);
            updateJob(jobId, {
              done,
              failed,
              activeIdxs: [...active].sort((a, b) => a - b),
            });
          },
        });
      };

      await Promise.all(
        activeAgentIds.map((agentId) => runAgentTasks(agentId, tasksByAgent.get(agentId)!)),
      );

      const finishedAll = done + failed >= idxs.length;
      updateJob(jobId, {
        status: finishedAll ? 'done' : 'stopped',
        done,
        failed,
        currentIdx: null,
        activeIdxs: [],
      });
    } catch (err) {
      console.error('[compression-job] 任务异常', jobId, err);
      updateJob(jobId, { status: 'stopped', currentIdx: null, activeIdxs: [] });
    } finally {
      runningJobs.delete(jobId);
      stopRequests.delete(jobId);
    }
  })();
}
