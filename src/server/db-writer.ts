import path from 'node:path';
import type { Worker } from 'node:worker_threads';
import type {
  DbWriteCommand,
  DbWriteParam,
  DbWriteRequest,
  DbWriteResponse,
  SqlWriteBatch,
} from './db-write-commands.ts';

type NodeWorkerModule = { Worker: typeof Worker };

function getWorkerConstructor(): typeof Worker {
  const mod = (
    process as NodeJS.Process & {
      getBuiltinModule?: (id: string) => NodeWorkerModule | undefined;
    }
  ).getBuiltinModule?.('node:worker_threads');

  if (!mod?.Worker) throw new Error('当前 Node 版本不支持 worker_threads');
  return mod.Worker;
}

const WRITE_TIMEOUT_MS = 30_000;
const IDLE_SHUTDOWN_MS = 2_000;
const WRITER_PATH =
  process.env.CHAPTERMEM_DB_WRITER_PATH ??
  path.join(process.cwd(), 'src/server/db-writer-worker.ts');

type PendingWrite = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type WriterState = {
  worker: Worker & { channel?: { unref?: () => void } };
  nextId: number;
  pending: Map<number, PendingWrite>;
  idleTimer?: NodeJS.Timeout;
};

declare global {
  // eslint-disable-next-line no-var
  var __chaptermemDbWriter: WriterState | undefined;
}

function createWriter(): WriterState {
  const env: NodeJS.ProcessEnv = { ...process.env, CHAPTERMEM_DB_WRITER: '1' };
  delete env.CHAPTERMEM_NO_DB;

  const execArgv = process.execArgv.filter((arg, index, all) => {
    if (arg === '--input-type') return false;
    if (arg.startsWith('--input-type=')) return false;
    return all[index - 1] !== '--input-type';
  });

  const WorkerCtor = getWorkerConstructor();
  const worker = new WorkerCtor(WRITER_PATH, { env, execArgv }) as WriterState['worker'];
  // 不让写线程阻止脚本退出；正式服务由 HTTP 监听保持存活。
  worker.unref();
  worker.channel?.unref?.();

  const state: WriterState = {
    worker,
    nextId: 1,
    pending: new Map(),
  };

  worker.on('message', (raw: unknown) => {
    const message = raw as DbWriteResponse;
    const pending = state.pending.get(message.id);
    if (!pending) return;
    state.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error));

    scheduleIdleShutdown(state);
  });

  const failAll = (error: Error) => {
    for (const [, pending] of state.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    state.pending.clear();
  };

  worker.on('error', failAll);
  worker.on('exit', (code) => {
    failAll(new Error(`数据库写线程退出（code=${code}）`));
    if (globalThis.__chaptermemDbWriter === state) {
      globalThis.__chaptermemDbWriter = undefined;
    }
  });

  globalThis.__chaptermemDbWriter = state;
  return state;
}

function scheduleIdleShutdown(state: WriterState): void {
  if (state.pending.size > 0) return;
  if (state.idleTimer) clearTimeout(state.idleTimer);

  state.idleTimer = setTimeout(() => {
    state.idleTimer = undefined;
    if (state.pending.size > 0) return;
    void state.worker.terminate();
  }, IDLE_SHUTDOWN_MS);
}

function getWriter(): WriterState {
  const state = globalThis.__chaptermemDbWriter ?? createWriter();
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = undefined;
  }
  return state;
}

/** 向唯一写线程提交命令，等事务提交后的 ack。 */
export function writeDb<T = void>(command: DbWriteCommand): Promise<T> {
  if (process.env.CHAPTERMEM_NO_DB === '1') {
    return Promise.reject(new Error('子进程不能直接写数据库'));
  }

  const state = getWriter();
  const id = state.nextId++;

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      state.pending.delete(id);
      reject(new Error(`数据库写入超时：${command.type}`));
    }, WRITE_TIMEOUT_MS);

    state.pending.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });

    const request: DbWriteRequest = { id, command };
    state.worker.postMessage(request);
  });
}

/** 提交单条写 SQL，必须 await。 */
export function writeSql(
  sql: string,
  params: DbWriteParam[] = [],
): Promise<number> {
  return writeDb<number>({
    type: 'sql',
    payload: { statements: [{ sql, params }] },
  });
}

/** 提交一组原子写 SQL，必须 await。 */
export function writeSqlBatch(batch: SqlWriteBatch): Promise<number> {
  return writeDb<number>({ type: 'sql', payload: batch });
}

/** 插入并返回自增 id，必须 await。 */
export function writeSqlInsert(
  sql: string,
  params: DbWriteParam[] = [],
): Promise<number> {
  return writeDb<number>({
    type: 'sql',
    payload: {
      statements: [{ sql, params }],
      returnLastInsertRowid: true,
    },
  });
}
