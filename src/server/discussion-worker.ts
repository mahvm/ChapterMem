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
  jobId: string;
  status: WorkerState;
  buffer: string[];
  pending: string[];
  resultText: string;
  error: string | null;
  leased: boolean;
  released: boolean;
  reasoningTail: string;
  loopDetected: boolean;
}

type WorkerIncoming =
  | { type: 'run'; job: DiscussionWorkerJob }
  | { type: 'poll'; jobId: string; cursor: number }
  | { type: 'grant'; jobId: string; cursor: number }
  | { type: 'abort'; jobId: string };

type WorkerOutgoing =
  | { type: 'poll_result'; jobId: string; cursor: number; chunks: string[]; status: WorkerState; text: string; error: string | null }
  | { type: 'leased_delta'; jobId: string; text: string }
  | { type: 'leased_end'; jobId: string; status: 'done' | 'error'; text: string; error: string | null }
  | { type: 'run_ack'; jobId: string };

const slots = new Map<string, SlotState>();
const controllers = new Map<string, AbortController>();

function send(message: WorkerOutgoing): void {
  if (process.send) process.send(message);
}

function normalizeSkipText(text: string): string {
  return text.replace(/[\s（）()“”"《》。.!！？?，,；;：:、]/g, '');
}

function looksLikeSkipPrefix(text: string): boolean {
  const normalized = normalizeSkipText(text);
  if (!normalized) return true;
  return '本轮无补充'.startsWith(normalized) || '无补充'.startsWith(normalized);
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
  if (history) turns.push({ role: 'system', content: `【此前讨论记录】\n${history}` });

  turns.push({ role: 'user', content: job.question });
  return turns;
}

function maybeRelease(slot: SlotState): void {
  if (!slot.leased || slot.released) return;
  if (slot.status === 'running') return;

  slot.released = true;
  send({
    type: 'leased_end',
    jobId: slot.jobId!,
    status: slot.status === 'error' ? 'error' : 'done',
    text: slot.resultText,
    error: slot.error,
  });

  slots.delete(slot.jobId!);
}

async function run(job: DiscussionWorkerJob): Promise<void> {
  const slot: SlotState = {
    jobId: job.jobId,
    status: 'running',
    buffer: [],
    pending: [],
    resultText: '',
    error: null,
    leased: false,
    released: false,
    reasoningTail: '',
    loopDetected: false,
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
      onReasoning: (piece) => {
        handleReasoning(slot, piece, controller);
      },
      onDelta: (piece) => {
        if (slot.status !== 'running') return;

        if (slot.leased) {
          send({ type: 'leased_delta', jobId: job.jobId, text: piece });
          return;
        }

        slot.pending.push(piece);
        const pendingText = slot.pending.join('');

        if (looksLikeSkipPrefix(pendingText)) return;

        slot.buffer.push(...slot.pending);
        slot.pending = [];
      },
    });

    if (slot.status !== 'running') return;
    slot.resultText = result.text || [...slot.buffer, ...slot.pending].join('');
    slot.status = 'done';
    maybeRelease(slot);
  } catch (err) {
    if (slot.status === 'done' || slot.status === 'error') return;
    slot.error = err instanceof Error ? err.message : String(err);
    slot.status = 'error';
    maybeRelease(slot);
  } finally {
    controllers.delete(job.jobId);
  }
}

function normalizeReasoning(text: string): string {
  return text
    .replace(/\s+/g, '')
    .replace(/[\p{P}\p{S}]/gu, '');
}

function isMeaninglessSymbols(text: string): boolean {
  if (!text) return false;
  return !/[\p{L}\p{N}]/u.test(text);
}

/**
 * 返回检测到的循环原因；没有异常返回 null。
 * 只监听 reasoning，不把思考内容发给界面。
 */
function detectReasoningLoop(tail: string): string | null {
  const compact = normalizeReasoning(tail);
  if (compact.length < 24) return null;

  // 短符号连续刷屏
  if (isMeaninglessSymbols(compact) && compact.length >= 20) {
    const unit = compact.slice(0, 1);
    if (unit && compact.split(unit).length - 1 >= 12) {
      return '思考中出现连续符号循环';
    }
  }

  // 末尾出现同一短模式连续重复
  for (let length = 2; length <= 12; length += 1) {
    const repeats = 6;
    const segment = compact.slice(-length * repeats);
    if (segment.length !== length * repeats) continue;

    const pattern = segment.slice(0, length);
    let repeated = true;
    for (let i = length; i < segment.length; i += length) {
      if (segment.slice(i, i + length) !== pattern) {
        repeated = false;
        break;
      }
    }
    if (repeated) return '思考中出现连续重复片段';
  }

  // 长短语/长句多次复现：如"让我重新理解用户的意思""我应该承认这个观察是对的"
  if (compact.length >= 300) {
    const counts = new Map<string, number>();
    const gramSize = 16;

    for (let i = 0; i + gramSize <= compact.length; i += 1) {
      const gram = compact.slice(i, i + gramSize);
      counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }

    for (const count of counts.values()) {
      if (count >= 6) return '思考中反复复述同一段内容';
    }
  }

  // 按句统计完全重复的判断句
  if (compact.length >= 300) {
    const sentences = tail
      .split(/[\n。！？!?；;]/)
      .map((part) => normalizeReasoning(part))
      .filter((part) => part.length >= 10);

    const counts = new Map<string, number>();
    for (const sentence of sentences) {
      counts.set(sentence, (counts.get(sentence) ?? 0) + 1);
    }

    for (const count of counts.values()) {
      if (count >= 4) return '思考中反复重写同一判断';
    }
  }

  return null;
}

function handleReasoning(slot: SlotState, piece: string, controller: AbortController): void {
  if (slot.status !== 'running' || slot.loopDetected) return;

  slot.reasoningTail = (slot.reasoningTail + piece).slice(-6000);
  const reason = detectReasoningLoop(slot.reasoningTail);
  if (!reason) return;

  slot.loopDetected = true;
  slot.error = `检测到思考异常：${reason}，已自动中止本轮`;
  slot.status = 'error';
  controller.abort();
  maybeRelease(slot);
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

  send({
    type: 'poll_result',
    jobId,
    cursor,
    chunks: slot.buffer.slice(cursor),
    status: slot.status,
    text: slot.resultText,
    error: slot.error,
  });
}

function handleGrant(jobId: string, cursor: number): void {
  const slot = slots.get(jobId);
  if (!slot) {
    send({
      type: 'leased_end',
      jobId,
      status: 'error',
      text: '',
      error: '任务不存在',
    });
    return;
  }

  slot.leased = true;

  for (const chunk of slot.buffer.slice(cursor)) {
    send({ type: 'leased_delta', jobId, text: chunk });
  }
  slot.buffer = [];

  maybeRelease(slot);
}

function handleAbort(jobId: string): void {
  const controller = controllers.get(jobId);
  if (controller) controller.abort();

  const slot = slots.get(jobId);
  if (slot && slot.status === 'running') {
    slot.error = '已中止';
    slot.status = 'error';
    maybeRelease(slot);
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

  if (input.type === 'grant' && input.jobId) {
    handleGrant(input.jobId, Number(input.cursor) || 0);
    return;
  }

  if (input.type === 'abort' && input.jobId) {
    handleAbort(input.jobId);
  }
});
