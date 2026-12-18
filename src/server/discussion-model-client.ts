import { Worker } from 'node:worker_threads';
import type { AiCallContext } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';
import type {
  ChatToolCall,
  ChatToolDefinition,
  ChatTurn,
  StreamResult,
} from './ai/types.ts';

export interface ModelCallMeta {
  jobId: string;
  turnId: string;
  phase: 'think' | 'finalize';
  callId: string;
  inputId: string;
  outputId: string;
}

interface ModelStreamOptions {
  settings: AiSettings;
  messages: ChatTurn[];
  signal: AbortSignal;
  disableThinking: boolean;
  tools?: ChatToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  context?: AiCallContext;
}

interface ModelStreamCallbacks {
  onDelta?: (text: string, seq: number) => void;
  onReasoning?: (text: string, seq: number) => void;
  onInput?: (messageCount: number) => void;
  onOutput?: (info: { stopReason: string; chars: number; toolCalls: number; deltaSeq: number }) => void;
}

interface PendingCall {
  resolve: (result: StreamResult) => void;
  reject: (error: Error) => void;
  callbacks: ModelStreamCallbacks;
  signal: AbortSignal;
  abortListener: () => void;
}

let worker: Worker | null = null;
let requestSeq = 0;
const pending = new Map<string, PendingCall>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cleanup(requestId: string): void {
  const item = pending.get(requestId);
  if (item) item.signal.removeEventListener('abort', item.abortListener);
  pending.delete(requestId);
}

function ensureWorker(): Worker {
  if (worker) return worker;

  worker = new Worker(
    new URL('./discussion-model-thread.ts', import.meta.url),
    { type: 'module' } as unknown as ConstructorParameters<typeof Worker>[1],
  );
  worker.unref?.();

  worker.on('message', (message: unknown) => {
    const event = message as {
      type?: string;
      requestId?: string;
      messageCount?: number;
      chars?: number;
      toolCalls?: number;
      deltaSeq?: number;
      result?: StreamResult;
      error?: string;
      stream?: 'text' | 'reasoning';
      seq?: number;
      text?: string;
    };
    if (!event?.requestId) return;

    const item = pending.get(event.requestId);
    if (!item) return;

    if (event.type === 'input') {
      item.callbacks.onInput?.(Number(event.messageCount ?? 0));
      return;
    }
    if (event.type === 'delta') {
      if (event.stream === 'reasoning') item.callbacks.onReasoning?.(String(event.text ?? ''), Number(event.seq ?? 0));
      else item.callbacks.onDelta?.(String(event.text ?? ''), Number(event.seq ?? 0));
      return;
    }
    if (event.type === 'done') {
      const result = event.result;
      if (!result) {
        cleanup(event.requestId);
        item.reject(new Error('模型线程返回空结果'));
        return;
      }
      item.callbacks.onOutput?.({
        stopReason: String(result.stopReason ?? 'stop'),
        chars: Number(event.chars ?? result.text.length),
        toolCalls: result.toolCalls.length,
        deltaSeq: Number(event.deltaSeq ?? 0),
      });
      cleanup(event.requestId);
      item.resolve(result);
      return;
    }
    if (event.type === 'error') {
      cleanup(event.requestId);
      item.reject(new Error(event.error || '模型线程调用失败'));
    }
  });

  const failAll = (error: unknown) => {
    const message = errorMessage(error);
    for (const [requestId, item] of [...pending.entries()]) {
      cleanup(requestId);
      item.reject(new Error(message));
    }
    worker = null;
  };

  worker.on('error', failAll);
  worker.on('exit', () => {
    if (pending.size > 0) failAll(new Error('模型线程意外退出'));
    worker = null;
  });

  return worker;
}

export async function streamChatInThread(
  options: ModelStreamOptions,
  _meta: ModelCallMeta,
  callbacks: ModelStreamCallbacks = {},
): Promise<StreamResult> {
  const activeWorker = ensureWorker();
  requestSeq += 1;
  const requestId = `${_meta.callId}:${requestSeq}`;

  return new Promise<StreamResult>((resolve, reject) => {
    const abortListener = () => {
      activeWorker.postMessage({ type: 'abort', requestId });
    };

    pending.set(requestId, {
      resolve,
      reject,
      callbacks,
      signal: options.signal,
      abortListener,
    });

    options.signal.addEventListener('abort', abortListener, { once: true });
    if (options.signal.aborted) abortListener();

    activeWorker.postMessage({
      type: 'stream',
      requestId,
      meta: _meta,
      options: {
        settings: options.settings,
        messages: options.messages,
        disableThinking: options.disableThinking,
        tools: options.tools,
        toolChoice: options.toolChoice,
        context: options.context,
      },
    });
  });
}
