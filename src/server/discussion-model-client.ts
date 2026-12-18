import { Worker } from 'node:worker_threads';
import type { AiCallContext } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';
import type {
  ChatToolDefinition,
  ChatTurn,
  StreamResult,
} from './ai/types.ts';
import type {
  ModelCallMeta,
  ModelMessageEnvelope,
  ModelThreadRegistration,
} from './ai/model-protocol.ts';

export type { ModelCallMeta, ModelMessageEnvelope } from './ai/model-protocol.ts';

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
  onDelta?: (text: string, seq: number, envelope: ModelMessageEnvelope) => void;
  onReasoning?: (text: string, seq: number, envelope: ModelMessageEnvelope) => void;
  onInput?: (messageCount: number, envelope: ModelMessageEnvelope) => void;
  onOutput?: (
    info: { stopReason: string; chars: number; toolCalls: number; deltaSeq: number },
    envelope: ModelMessageEnvelope,
  ) => void;
  onRegister?: (registration: ModelThreadRegistration) => void;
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
let outboundSeq = 0;
const pending = new Map<string, PendingCall>();
const registrations = new Set<string>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cleanup(requestId: string): void {
  const item = pending.get(requestId);
  if (item) item.signal.removeEventListener('abort', item.abortListener);
  pending.delete(requestId);
}

function outboundEnvelope(
  meta: ModelCallMeta,
  requestId: string,
  kind: string,
): ModelMessageEnvelope {
  outboundSeq += 1;
  return {
    messageId: `${requestId}:msg:${outboundSeq}`,
    seq: outboundSeq,
    generation: meta.generation,
    jobId: meta.jobId,
    runId: meta.callId,
    turnId: meta.turnId,
    requestId,
    kind,
    direction: 'main-to-thread',
    source: {
      processId: meta.processId,
      threadId: `${meta.processId}:main`,
      agentId: `${meta.jobId}:worker-main`,
      role: 'worker-main',
    },
    target: {
      processId: meta.processId,
      threadId: meta.threadId,
      agentId: meta.agentId,
      role: meta.role,
    },
    at: Date.now(),
  };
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
      envelope?: ModelMessageEnvelope;
      messageCount?: number;
      chars?: number;
      toolCalls?: number;
      deltaSeq?: number;
      result?: StreamResult;
      error?: string;
      stream?: 'text' | 'reasoning';
      text?: string;
    };
    if (!event?.envelope?.requestId) return;

    const item = pending.get(event.envelope.requestId);
    if (!item) return;

    if (event.type === 'input') {
      item.callbacks.onInput?.(Number(event.messageCount ?? 0), event.envelope);
      return;
    }
    if (event.type === 'delta') {
      if (event.stream === 'reasoning') {
        item.callbacks.onReasoning?.(String(event.text ?? ''), Number(event.deltaSeq ?? 0), event.envelope);
      } else {
        item.callbacks.onDelta?.(String(event.text ?? ''), Number(event.deltaSeq ?? 0), event.envelope);
      }
      return;
    }
    if (event.type === 'done') {
      const result = event.result;
      if (!result) {
        cleanup(event.envelope.requestId);
        item.reject(new Error('模型线程返回空结果'));
        return;
      }
      item.callbacks.onOutput?.(
        {
          stopReason: String(result.stopReason ?? 'stop'),
          chars: Number(event.chars ?? result.text.length),
          toolCalls: result.toolCalls.length,
          deltaSeq: Number(event.deltaSeq ?? 0),
        },
        event.envelope,
      );
      cleanup(event.envelope.requestId);
      item.resolve(result);
      return;
    }
    if (event.type === 'error') {
      cleanup(event.envelope.requestId);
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
  meta: ModelCallMeta,
  callbacks: ModelStreamCallbacks = {},
): Promise<StreamResult> {
  const activeWorker = ensureWorker();

  const registrationKey = `${meta.generation}:${meta.threadId}:${meta.agentId}`;
  if (!registrations.has(registrationKey)) {
    registrations.add(registrationKey);
    callbacks.onRegister?.({
      processId: meta.processId,
      threadId: meta.threadId,
      agentId: meta.agentId,
      role: meta.role,
      accepts: ['model_stream_request', 'abort'],
      emits: ['model_input', 'text_delta', 'reasoning_delta', 'model_output', 'tool_call_intent', 'model_error'],
      generation: meta.generation,
      jobId: meta.jobId,
    });
  }

  requestSeq += 1;
  const requestId = `${meta.callId}:${requestSeq}`;

  return new Promise<StreamResult>((resolve, reject) => {
    const abortListener = () => {
      activeWorker.postMessage({
        type: 'abort',
        envelope: outboundEnvelope(meta, requestId, 'abort'),
      });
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
      envelope: outboundEnvelope(meta, requestId, 'model_stream_request'),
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
  });
}
