import { parentPort } from 'node:worker_threads';
import type { DbWriteRequest, DbWriteResponse } from './db-write-commands.ts';
import { executeDbWrite } from './db-write-executor.ts';

if (!parentPort) {
  throw new Error('数据库写线程必须通过 worker_threads 启动');
}

const port = parentPort;

port.on('message', (raw: unknown) => {
  const request = raw as DbWriteRequest;
  let response: DbWriteResponse;

  try {
    const result = executeDbWrite(request.command);
    response = { id: request.id, ok: true, result };
  } catch (error) {
    response = {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  port.postMessage(response);
});
