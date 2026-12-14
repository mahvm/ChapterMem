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
  warning: string | null;
}

type WorkerIncoming =
  | { type: 'run'; job: DiscussionWorkerJob }
  | { type: 'poll'; jobId: string; cursor: number }
  | { type: 'grant'; jobId: string; cursor: number }
  | { type: 'abort'; jobId: string };

type WorkerOutgoing =
  | { type: 'poll_result'; jobId: string; cursor: number; chunks: string[]; status: WorkerState; text: string; error: string | null; warning: string | null }
  | { type: 'leased_delta'; jobId: string; text: string }
  | { type: 'leased_end'; jobId: string; status: 'done' | 'error'; text: string; error: string | null; warning: string | null }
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
    warning: slot.warning,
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
    warning: null,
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

const SENTENCE_SEPARATOR = /[，,。.\n\r]+/u;

function normalizeSentence(text: string): string {
  return text
    .trim()
    .replace(/^[-*•\d.、]+/u, '')
    .replace(/[\p{P}\p{S}]/gu, '')
    .replace(/\s+/gu, '')
    .toLocaleLowerCase();
}

/** 第一类：无意义符号循环，例如 "........" / "？？？？？"。 */
function detectSymbolLoop(tail: string): string | null {
  const compact = tail.replace(/\s+/gu, '');
  if (!compact || compact.length < 12) return null;
  if (/[\p{L}\p{N}]/u.test(compact)) return null;

  for (let length = 1; length <= 6; length += 1) {
    if (compact.length < length * 5) continue;

    const pattern = compact.slice(0, length);
    let repeated = true;
    for (let i = length; i < compact.length; i += length) {
      if (compact.slice(i, i + length) !== pattern) {
        repeated = false;
        break;
      }
    }
    if (repeated) return '思考中出现无意义符号循环';
  }

  if (compact.length >= 30) return '思考中出现无意义符号刷屏';
  return null;
}

/** 第二类：同一短句重复超过 4 次。兼容中文逗号/句号和英文逗号/句点。 */
function detectRepeatedSentence(tail: string): string | null {
  const counts = new Map<string, number>();

  for (const raw of tail.split(SENTENCE_SEPARATOR)) {
    const sentence = normalizeSentence(raw);
    if (sentence.length < 4) continue;
    counts.set(sentence, (counts.get(sentence) ?? 0) + 1);
  }

  for (const count of counts.values()) {
    if (count > 4) return '思考中同一短句重复超过4次';
  }

  return null;
}

/**
 * 返回检测到的循环原因；没有异常返回 null。
 * 只监听 reasoning，不把思考内容发给界面。
 */
function detectReasoningLoop(tail: string): string | null {
  return detectSymbolLoop(tail) ?? detectRepeatedSentence(tail);
}

function handleReasoning(slot: SlotState, piece: string, controller: AbortController): void {
  if (slot.status !== 'running' || slot.loopDetected) return;

  slot.reasoningTail = (slot.reasoningTail + piece).slice(-6000);
  const reason = detectReasoningLoop(slot.reasoningTail);
  if (!reason) return;

  slot.loopDetected = true;
  slot.error =
    `检测到思考异常：${reason}，已停止该成员的模型请求；本轮其他成员继续`;
  slot.status = 'error';

  // 只停止这个 worker 对应的 AI 请求，不停止整轮调度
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
      warning: null,
    });
    return;
  }

  const warning = slot.warning;
  slot.warning = null;

  send({
    type: 'poll_result',
    jobId,
    cursor,
    chunks: slot.buffer.slice(cursor),
    status: slot.status,
    text: slot.resultText,
    error: slot.error,
    warning,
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
      warning: null,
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
