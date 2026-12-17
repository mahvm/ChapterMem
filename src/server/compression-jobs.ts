import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { getDb, nowIso, withTransaction } from './db.ts';
import { saveCompression } from './compression.ts';
import { resolveChapterCompressErrors, listJobErrorsByJob, recordJobError } from './job-errors.ts';
import { classifyCompressionError } from './error-code.ts';
import { getChapter } from './books.ts';
import { agentSettings, buildAgentPrompt, getAgent } from './discussions.ts';
import { recordAiCall } from './ai/records.ts';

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

export type CompressionLiveStatus =
  | 'starting'
  | 'streaming'
  | 'done'
  | 'stopped'
  | 'error';

export interface CompressionLiveState {
  jobId: string;
  agentId: string;
  idx: number;
  attempt: number;
  status: CompressionLiveStatus;
  reasoning: string;
  content: string;
  message?: string;
  updatedAt: number;
}

export type CompressionEvent =
  | { type: 'snapshot'; jobId: string; states: CompressionLiveState[] }
  | { type: 'chapter_start'; jobId: string; state: CompressionLiveState }
  | {
      type: 'attempt_start';
      jobId: string;
      agentId: string;
      idx: number;
      attempt: number;
    }
  | { type: 'reasoning_delta'; jobId: string; agentId: string; idx: number; text: string }
  | { type: 'text_delta'; jobId: string; agentId: string; idx: number; text: string }
  | { type: 'chapter_done'; jobId: string; state: CompressionLiveState }
  | { type: 'chapter_stopped'; jobId: string; state: CompressionLiveState }
  | { type: 'chapter_error'; jobId: string; state: CompressionLiveState }
  | { type: 'job_status'; jobId: string; status: JobStatus };

type CompressionWorkerMessage =
  | { type: 'attempt_start'; jobId: string; generation: string; attempt: number }
  | { type: 'reasoning_delta'; jobId: string; generation: string; text: string }
  | { type: 'text_delta'; jobId: string; generation: string; text: string }
  | {
      type: 'done';
      jobId: string;
      generation: string;
      result: {
        content: string;
        chars: number;
        limit: number;
        overLimit: boolean;
        model: string;
        thinking: boolean;
        agentId: string;
        agentName: string;
        originalChars: number;
        ratioMax: number;
        ratioMin: number;
      };
    }
  | { type: 'stopped'; jobId: string; generation: string; content: string }
  | { type: 'error'; jobId: string; generation: string; message: string }
  | {
      type: 'ai_call';
      jobId: string;
      generation: string;
      status: 'success' | 'error' | 'cancelled';
      modelCode: string;
      modelName?: string;
      agentId?: string | null;
      agentName?: string | null;
      bookId?: string | null;
      chapterId?: number | null;
      inputTokens?: number;
      outputTokens?: number;
      hasUsage: boolean;
      durationMs: number;
      inputPreview?: string;
      outputPreview?: string;
      errorMsg?: string;
    };

interface CompressionTask {
  idx: number;
  generation: string;
  resolve: (result: CompressionWorkerMessage) => void;
  reject: (error: Error) => void;
  state: CompressionLiveState;
  timer: NodeJS.Timeout;
}

interface CompressionLane {
  agentId: string;
  child: ChildProcess;
  current: CompressionTask | null;
  generation: number;
}

interface ActiveCompressionJob {
  id: string;
  bookId: string;
  recompress: boolean;
  queue: number[];
  activeIdxs: Set<number>;
  done: number;
  failed: number;
  total: number;
  lanes: Map<string, CompressionLane>;
  lastStates: Map<string, CompressionLiveState>;
  stopping: boolean;
  finished: boolean;
  forceStopTimer?: NodeJS.Timeout;
}

interface CompressionRuntime {
  emitter: EventEmitter;
  jobs: Map<string, ActiveCompressionJob>;
}

const RUNTIME_KEY = '__chaptermemCompressionRuntime';
const runtimeGlobal = globalThis as typeof globalThis & {
  [RUNTIME_KEY]?: CompressionRuntime;
};

const runtime: CompressionRuntime =
  runtimeGlobal[RUNTIME_KEY] ??
  (runtimeGlobal[RUNTIME_KEY] = {
    emitter: new EventEmitter(),
    jobs: new Map(),
  });
runtime.emitter.setMaxListeners(0);

const COMPRESSION_WORKER_PATH =
  process.env.COMPRESSION_WORKER_PATH ?? path.join(process.cwd(), 'src/server/compression-worker.ts');

function compressionTimeoutMs(): number {
  const value = Number(process.env.DISCUSSION_WORKER_TIMEOUT_MS ?? 600000);
  return Number.isFinite(value) ? Math.max(1000, Math.floor(value)) : 600000;
}

function emitCompressionEvent(event: CompressionEvent): void {
  runtime.emitter.emit(`compression:${event.jobId}`, event);
}

export function subscribeCompressionEvents(
  jobId: string,
  listener: (event: CompressionEvent) => void,
): () => void {
  const eventName = `compression:${jobId}`;
  runtime.emitter.on(eventName, listener);
  return () => runtime.emitter.off(eventName, listener);
}

export function getCompressionSnapshot(jobId: string): CompressionLiveState[] {
  const active = runtime.jobs.get(jobId);
  if (!active) return [];
  return [...active.lastStates.values()].sort((a, b) => a.idx - b.idx);
}

function liveState(
  jobId: string,
  agentId: string,
  idx: number,
): CompressionLiveState {
  return {
    jobId,
    agentId,
    idx,
    attempt: 0,
    status: 'starting',
    reasoning: '',
    content: '',
    updatedAt: Date.now(),
  };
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
  if (!row) return null;

  const job = toJob(row);
  if (job.status === 'stopping' && !runtime.jobs.has(job.id)) {
    await updateJobAsync(job.id, {
      status: 'stopped',
      currentIdx: null,
      activeIdxs: [],
    }).catch((error) => {
      console.error('[compression-job] 恢复遗留停止任务失败', job.id, error);
    });
    return { ...job, status: 'stopped', currentIdx: null, activeIdxs: [] };
  }

  return job;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function updateJobAsync(
  id: string,
  patch: Partial<
    Pick<CompressionJob, 'status' | 'done' | 'failed' | 'currentIdx' | 'activeIdxs'>
  >,
): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      updateJob(id, patch);
      return;
    } catch (error) {
      const locked = error instanceof Error && /locked|busy/i.test(error.message);
      if (!locked || attempt === 7) throw error;
      await sleep(100 * (attempt + 1));
    }
  }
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

  const active = runtime.jobs.get(id);
  if (!active) {
    await updateJobAsync(id, { status: 'stopped', currentIdx: null, activeIdxs: [] });
    emitCompressionEvent({ type: 'job_status', jobId: id, status: 'stopped' });
    return;
  }

  active.stopping = true;

  for (const lane of active.lanes.values()) {
    const current = lane.current;
    if (!current) continue;
    try {
      lane.child.send({ type: 'abort', jobId: id, generation: current.generation });
    } catch {
      // 子进程可能已经退出
    }
  }

  await updateJobAsync(id, { status: 'stopping' });
  emitCompressionEvent({ type: 'job_status', jobId: id, status: 'stopping' });

  if (!active.forceStopTimer) {
    active.forceStopTimer = setTimeout(() => {
      if (!active.finished) finishActiveJob(active);
    }, 8000);
    active.forceStopTimer.unref?.();
  }
}

/** 终止某个智能体当前章节；它完成后会继续领取下一章。 */
export function abortCompressionAgent(jobId: string, agentId: string): boolean {
  const active = runtime.jobs.get(jobId);
  if (!active) return false;

  const lane = active.lanes.get(agentId);
  const current = lane?.current;
  if (!lane || !current) return false;

  try {
    lane.child.send({
      type: 'abort',
      jobId,
      generation: current.generation,
    });
    return true;
  } catch {
    return false;
  }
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

function updateActiveProgress(active: ActiveCompressionJob): void {
  updateJob(active.id, {
    done: active.done,
    failed: active.failed,
    currentIdx: [...active.activeIdxs].sort((a, b) => a - b)[0] ?? null,
    activeIdxs: [...active.activeIdxs].sort((a, b) => a - b),
  });
}

async function startCompressionTask(
  active: ActiveCompressionJob,
  lane: CompressionLane,
  idx: number,
): Promise<CompressionWorkerMessage> {
  const generation = `${active.id}:${lane.generation++}`;
  const state = liveState(active.id, lane.agentId, idx);

  const chapter = await getChapter(active.bookId, idx);
  if (!chapter || !chapter.body.trim()) throw new Error('章节不存在或没有正文');

  const agent = await getAgent(lane.agentId);
  if (!agent) throw new Error('压缩智能体不存在');

  const payload = {
    type: 'run' as const,
    jobId: active.id,
    generation,
    bookId: active.bookId,
    idx,
    body: chapter.body,
    originalChars: chapter.chars || chapter.body.replace(/\s/g, '').length,
    ratioMax: chapter.ratioMax,
    ratioMin: chapter.ratioMin,
    settings: agentSettings(agent),
    systemPrompt: buildAgentPrompt(agent),
    agentId: agent.id,
    agentName: agent.name,
    maxCorrections: 3,
  };

  active.lastStates.set(lane.agentId, state);
  active.activeIdxs.add(idx);
  emitCompressionEvent({ type: 'chapter_start', jobId: active.id, state });
  updateActiveProgress(active);

  return new Promise<CompressionWorkerMessage>((resolve, reject) => {
    const timer = setTimeout(() => {
      lane.child.kill('SIGKILL');
      reject(new Error('压缩任务超时'));
    }, compressionTimeoutMs());

    lane.current = { idx, generation, resolve, reject, state, timer };

    try {
      lane.child.send(payload);
    } catch (error) {
      clearTimeout(timer);
      lane.current = null;
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function handleCompressionWorkerMessage(
  active: ActiveCompressionJob,
  lane: CompressionLane,
  raw: unknown,
): void {
  const message = raw as CompressionWorkerMessage;
  const task = lane.current;
  if (!task || message?.jobId !== active.id || message.generation !== task.generation) return;

  if (message.type === 'ai_call') {
    try {
      recordAiCall({
        scene: 'compression',
        agentId: message.agentId ?? null,
        agentName: message.agentName ?? '未指定智能体',
        status: message.status,
        modelCode: message.modelCode,
        modelName: message.modelName ?? message.modelCode,
        inputTokens: message.inputTokens ?? 0,
        outputTokens: message.outputTokens ?? 0,
        usageSource: message.hasUsage ? 'reported' : 'unavailable',
        durationMs: message.durationMs,
        errorMsg: message.errorMsg,
        bookId: message.bookId ?? active.bookId,
        chapterId: message.chapterId ?? task.idx,
        inputPreview: message.inputPreview,
        outputPreview: message.outputPreview,
      });
    } catch (error) {
      console.error('[compression-job] 记录 AI 调用失败', active.id, error);
    }
    return;
  }

  if (message.type === 'attempt_start') {
    task.state.attempt = message.attempt;
    task.state.status = 'streaming';
    task.state.reasoning = '';
    task.state.content = '';
    task.state.updatedAt = Date.now();
    emitCompressionEvent({
      type: 'attempt_start',
      jobId: active.id,
      agentId: lane.agentId,
      idx: task.idx,
      attempt: message.attempt,
    });
    return;
  }

  if (message.type === 'reasoning_delta') {
    task.state.status = 'streaming';
    task.state.reasoning = `${task.state.reasoning}${message.text}`.slice(0, 50000);
    task.state.updatedAt = Date.now();
    emitCompressionEvent({
      type: 'reasoning_delta',
      jobId: active.id,
      agentId: lane.agentId,
      idx: task.idx,
      text: message.text,
    });
    return;
  }

  if (message.type === 'text_delta') {
    task.state.status = 'streaming';
    task.state.content = `${task.state.content}${message.text}`.slice(0, 50000);
    task.state.updatedAt = Date.now();
    emitCompressionEvent({
      type: 'text_delta',
      jobId: active.id,
      agentId: lane.agentId,
      idx: task.idx,
      text: message.text,
    });
    return;
  }

  clearTimeout(task.timer);
  lane.current = null;

  if (message.type === 'done') {
    task.state.status = 'done';
    task.state.content = message.result.content;
    task.state.message = undefined;
    active.done += 1;

    void saveCompression({
      bookId: active.bookId,
      idx: task.idx,
      content: message.result.content,
      originalChars: message.result.originalChars,
      ratioMax: message.result.ratioMax,
      ratioMin: message.result.ratioMin,
      model: message.result.model,
      thinking: message.result.thinking,
      agentId: message.result.agentId,
      agentName: message.result.agentName,
    }).catch((error) => {
      console.error('[compression-job] 保存压缩正文失败', task.idx, error);
    });
    try {
      resolveChapterCompressErrors(active.bookId, task.idx);
    } catch (error) {
      console.error('[compression-job] 标记压缩告警已解决失败', task.idx, error);
    }

    emitCompressionEvent({ type: 'chapter_done', jobId: active.id, state: task.state });
  } else if (message.type === 'stopped') {
    task.state.status = 'stopped';
    task.state.content = message.content || task.state.content;
    task.state.message = '已停止';
    active.failed += 1;
    emitCompressionEvent({ type: 'chapter_stopped', jobId: active.id, state: task.state });
  } else {
    task.state.status = 'error';
    task.state.message = message.message;
    active.failed += 1;
    try {
      recordError(active.bookId, active.id, task.idx, message.message);
    } catch (error) {
      console.error('[compression-job] 记录压缩错误失败', task.idx, error);
    }
    emitCompressionEvent({ type: 'chapter_error', jobId: active.id, state: task.state });
  }

  task.state.updatedAt = Date.now();
  active.lastStates.set(lane.agentId, task.state);
  active.activeIdxs.delete(task.idx);
  task.resolve(message);

  void updateJobAsync(active.id, {
    done: active.done,
    failed: active.failed,
    activeIdxs: [...active.activeIdxs],
  }).catch((error) => {
    console.error('[compression-job] 更新任务进度失败', active.id, error);
  });
}

function spawnCompressionLane(active: ActiveCompressionJob, agentId: string): CompressionLane {
  const child = spawn(process.execPath, [COMPRESSION_WORKER_PATH], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, CHAPTERMEM_NO_DB: '1' },
  });

  const lane: CompressionLane = { agentId, child, current: null, generation: 0 };

  child.on('message', (message: unknown) => {
    handleCompressionWorkerMessage(active, lane, message);
  });

  child.on('exit', () => {
    const current = lane.current;
    if (!current) return;
    clearTimeout(current.timer);
    lane.current = null;
    current.reject(new Error('压缩子进程退出'));
  });

  return lane;
}

async function runCompressionLane(active: ActiveCompressionJob, lane: CompressionLane): Promise<void> {
  while (!active.stopping && active.queue.length > 0) {
    const idx = active.queue.shift();
    if (idx === undefined) break;

    try {
      await startCompressionTask(active, lane, idx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const state = liveState(active.id, lane.agentId, idx);
      state.status = 'error';
      state.message = message;
      active.failed += 1;
      active.lastStates.set(lane.agentId, state);
      recordError(active.bookId, active.id, idx, message);
      emitCompressionEvent({ type: 'chapter_error', jobId: active.id, state });
      updateActiveProgress(active);
    }
  }
}

function finishActiveJob(active: ActiveCompressionJob): void {
  if (active.finished) return;
  active.finished = true;

  const status: JobStatus = active.stopping ? 'stopped' : 'done';

  for (const lane of active.lanes.values()) {
    lane.child.kill();
  }
  if (active.forceStopTimer) clearTimeout(active.forceStopTimer);
  runtime.jobs.delete(active.id);

  void updateJobAsync(active.id, {
    status,
    done: active.done,
    failed: active.failed,
    currentIdx: null,
    activeIdxs: [],
  })
    .catch((error) => {
      console.error('[compression-job] 结束任务写库失败，执行兜底更新', active.id, error);
      try {
        getDb()
          .prepare(
            `UPDATE compression_jobs
                SET status = ?, done = ?, failed = ?, current_idx = NULL, active_idxs = '[]', updated_at = ?
              WHERE id = ?`,
          )
          .run(status, active.done, active.failed, nowIso(), active.id);
      } catch (fallbackError) {
        console.error('[compression-job] 兜底更新失败', active.id, fallbackError);
      }
    })
    .finally(() => {
      emitCompressionEvent({ type: 'job_status', jobId: active.id, status });
    });
}

/** 启动压缩运行时：主进程持有章节池，按 agent 派发并续派。 */
export function runJob(jobId: string, recompress: boolean): void {
  if (runtime.jobs.has(jobId)) return;

  void (async () => {
    try {
      const job = await getJob(jobId);
      if (!job || job.status !== 'running') return;

      const queue = listChapterIdxs(job.bookId, recompress);
      const agentIds = job.agentIds.slice(0, Math.max(1, job.concurrency));
      if (agentIds.length === 0) throw new Error('任务未指定压缩智能体');

      const active: ActiveCompressionJob = {
        id: job.id,
        bookId: job.bookId,
        recompress,
        queue,
        activeIdxs: new Set(),
        done: job.done,
        failed: job.failed,
        total: job.total,
        lanes: new Map(),
        lastStates: new Map(),
        stopping: false,
        finished: false,
      };

      runtime.jobs.set(job.id, active);

      for (const agentId of agentIds) {
        active.lanes.set(agentId, spawnCompressionLane(active, agentId));
      }

      await Promise.all(
        [...active.lanes.values()].map((lane) => runCompressionLane(active, lane)),
      );

      finishActiveJob(active);
    } catch (error) {
      console.error('[compression-job] 任务异常', jobId, error);
      updateJob(jobId, { status: 'stopped', currentIdx: null, activeIdxs: [] });
      emitCompressionEvent({ type: 'job_status', jobId, status: 'stopped' });
      runtime.jobs.delete(jobId);
    }
  })();
}
