import { streamChat, type ChatTurn } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';

export interface DiscussionWorkerJob {
  jobId: string;
  settings: AiSettings;
  agent: {
    id: string;
    name: string;
    description: string;
  };
  instruction: string[];
  files: { name: string; content: string }[];
  history: string;
  question: string;
  disableThinking: boolean;
}

type WorkerState = 'idle' | 'running' | 'done' | 'error';

interface SlotState {
  jobId: string | null;
  status: WorkerState;
  /** 尚未被主进程取走的增量片段 */
  buffer: string[];
  resultText: string;
  error: string | null;
}

type WorkerIncoming =
  | { type: 'run'; job: DiscussionWorkerJob }
  | { type: 'poll'; jobId: string; cursor: number }
  | { type: 'abort'; jobId: string };

type WorkerOutgoing =
  | {
      type: 'poll_result';
      jobId: string;
      cursor: number;
      chunks: string[];
      status: WorkerState;
      text: string;
      error: string | null;
    }
  | { type: 'run_ack'; jobId: string };

const slots = new Map<string, SlotState>();
const controllers = new Map<string, AbortController>();

function send(message: WorkerOutgoing): void {
  if (process.send) process.send(message);
}

function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;

  for (const ch of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/.test(ch)) cjk += 1;
    else other += 1;
  }

  return cjk + Math.ceil(other / 4);
}

function truncateByBudget(text: string, budgetTokens: number): string {
  if (estimateTokens(text) <= budgetTokens) return text;
  return text.slice(-Math.max(1000, budgetTokens));
}

function buildTurns(job: DiscussionWorkerJob): ChatTurn[] {
  const turns: ChatTurn[] = [
    { role: 'system', content: job.instruction.filter(Boolean).join('\n') },
  ];

  for (const file of job.files) {
    turns.push({
      role: 'system',
      content: `【你的资料：${file.name}｜全文】\n${file.content}`,
    });
  }

  const history = truncateByBudget(
    job.history,
    Math.max(1000, Math.floor(job.settings.contextBudget * 0.6)),
  );

  if (history) {
    turns.push({ role: 'system', content: `【此前讨论记录】\n${history}` });
  }

  turns.push({ role: 'user', content: job.question });
  return turns;
}

async function run(job: DiscussionWorkerJob): Promise<void> {
  const slot: SlotState = {
    jobId: job.jobId,
    status: 'running',
    buffer: [],
    resultText: '',
    error: null,
  };
  slots.set(job.jobId, slot);

  const controller = new AbortController();
  controllers.set(job.jobId, controller);

  try {
    const result = await streamChat({
      settings: job.settings,
      messages: buildTurns(job),
      signal: controller.signal,
      disableThinking: job.disableThinking,
      onDelta: (piece) => {
        if (slot.status !== 'running') return;
        slot.buffer.push(piece);
      },
    });

    if (slot.status !== 'running') return;

    slot.resultText = result.text || slot.buffer.join('');
    slot.status = 'done';
  } catch (err) {
    if (slot.status === 'done' || slot.status === 'error') return;
    slot.error = err instanceof Error ? err.message : String(err);
    slot.status = 'error';
  } finally {
    controllers.delete(job.jobId);
  }
}

function handlePoll(jobId: string, cursor: number): void {
  const slot = slots.get(jobId);
  if (!slot) {
    send({
      type: 'poll_result',
      jobId,
      cursor,
      chunks: [],
      status: 'idle',
      text: '',
      error: '任务不存在',
    });
    return;
  }

  const chunks = slot.buffer.slice(cursor);
  const nextCursor = cursor + chunks.length;

  send({
    type: 'poll_result',
    jobId,
    cursor: nextCursor,
    chunks,
    status: slot.status,
    text: slot.resultText,
    error: slot.error,
  });

  if ((slot.status === 'done' || slot.status === 'error') && nextCursor >= slot.buffer.length) {
    slots.delete(jobId);
  }
}

function handleAbort(jobId: string): void {
  const controller = controllers.get(jobId);
  if (controller) controller.abort();

  const slot = slots.get(jobId);
  if (slot && slot.status === 'running') {
    slot.error = '已中止';
    slot.status = 'error';
  }
}

process.on('disconnect', () => {
  for (const controller of controllers.values()) controller.abort();
  process.exit(0);
});

process.on('message', (message: unknown) => {
  const input = message as WorkerIncoming;
  if (!input || typeof input.type !== 'string') return;

  if (input.type === 'run' && input.job) {
    void run(input.job);
    send({ type: 'run_ack', jobId: input.job.jobId });
    return;
  }

  if (input.type === 'poll' && input.jobId) {
    handlePoll(input.jobId, Number(input.cursor) || 0);
    return;
  }

  if (input.type === 'abort' && input.jobId) {
    handleAbort(input.jobId);
  }
});
