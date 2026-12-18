import { Worker } from 'node:worker_threads';
import { streamChat, type AiCallContext } from './ai/client.ts';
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
let workerBroken = false;
let requestSeq = 0;
const pending = new Map<string, PendingCall>();

function annotateToolCalls(calls: ChatToolCall[], meta: ModelCallMeta): ChatToolCall[] {
  return calls.map((call, index) => ({
    ...call,
    index,
    callNo: `${meta.callId}:tool:${index + 1}`,
  }));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function ensureWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;

  try {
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
        stopReason?: string;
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
      workerBroken = true;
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
  } catch {
    workerBroken = true;
    worker = null;
    return null;
  }
}

function cleanup(requestId: string): void {
  const item = pending.get(requestId);
  if (item) item.signal.removeEventListener('abort', item.abortListener);
  pending.delete(requestId);
}

async function streamChatDirect(
  options: ModelStreamOptions,
  meta: ModelCallMeta,
  callbacks: ModelStreamCallbacks,
): Promise<StreamResult> {
  callbacks.onInput?.(options.messages.length);
  let deltaSeq = 0;
  let chars = 0;

  const result = await streamChat({
    settings: options.settings,
    messages: options.messages,
    signal: options.signal,
    disableThinking: options.disableThinking,
    tools: options.tools,
    toolChoice: options.toolChoice,
    context: options.context,
    recordCalls: false,
    onReasoning: (text) => {
      deltaSeq += 1;
      callbacks.onReasoning?.(text, deltaSeq);
    },
    onDelta: (text) => {
      deltaSeq += 1;
      chars += text.length;
      callbacks.onDelta?.(text, deltaSeq);
    },
  });

  result.toolCalls = annotateToolCalls(result.toolCalls, meta);
  callbacks.onOutput?.({
    stopReason: String(result.stopReason ?? 'stop'),
    chars,
    toolCalls: result.toolCalls.length,
    deltaSeq,
  });
  return result;
}

export async function streamChatInThread(
  options: ModelStreamOptions,
  meta: ModelCallMeta,
  callbacks: ModelStreamCallbacks = {},
): Promise<StreamResult> {
  const activeWorker = ensureWorker();
  if (!activeWorker) return streamChatDirect(options, meta, callbacks);

  requestSeq += 1;
  const requestId = `${meta.callId}:${requestSeq}`;
  let sawThreadActivity = false;

  const wrappedCallbacks: ModelStreamCallbacks = {
    onInput: (messageCount) => {
      sawThreadActivity = true;
      callbacks.onInput?.(messageCount);
    },
    onReasoning: (text, seq) => {
      sawThreadActivity = true;
      callbacks.onReasoning?.(text, seq);
    },
    onDelta: (text, seq) => {
      sawThreadActivity = true;
      callbacks.onDelta?.(text, seq);
    },
    onOutput: callbacks.onOutput,
  };

  return new Promise<StreamResult>((resolve, reject) => {
    const abortListener = () => {
      activeWorker.postMessage({ type: 'abort', requestId });
    };

    pending.set(requestId, {
      resolve,
      reject,
      callbacks: wrappedCallbacks,
      signal: options.signal,
      abortListener,
    });

    options.signal.addEventListener('abort', abortListener, { once: true });
    if (options.signal.aborted) abortListener();

    activeWorker.postMessage({
      type: 'stream',
      requestId,
      meta,
      options: {
        settings: options.settings,
        messages: options.messages,
        disableThinking: options.disableThinking,
        tools: options.tools,
        toolChoice: options.toolChoice,
        context: options.context,
      },
    });
  }).catch((error) => {
    if (options.signal.aborted || sawThreadActivity) throw error;
    return streamChatDirect(options, meta, callbacks);
  });
}
