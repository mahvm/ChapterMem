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

type WorkerMessage =
  | { type: 'delta'; jobId: string; text: string }
  | {
      type: 'done';
      jobId: string;
      text: string;
      usage?: { promptTokens?: number; completionTokens?: number };
    }
  | { type: 'error'; jobId: string; message: string };

function send(message: WorkerMessage): void {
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
  const turns = buildTurns(job);
  let text = '';

  const result = await streamChat({
    settings: job.settings,
    messages: turns,
    disableThinking: job.disableThinking,
    onDelta: (piece) => {
      text += piece;
      send({ type: 'delta', jobId: job.jobId, text: piece });
    },
  });

  send({
    type: 'done',
    jobId: job.jobId,
    text: result.text || text,
    usage: result.usage,
  });
}

process.on('disconnect', () => {
  process.exit(0);
});

process.on('message', (message: unknown) => {
  const job = message as { type?: string; job?: DiscussionWorkerJob };
  if (job?.type !== 'run' || !job.job) return;

  run(job.job).catch((err: unknown) => {
    const text = err instanceof Error ? err.message : String(err);
    send({ type: 'error', jobId: job.job!.jobId, message: text });
  });
});
