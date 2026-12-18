import { parentPort } from 'node:worker_threads';
import { streamChat, type ChatToolCall } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';
import type { AiCallContext } from './ai/client.ts';
import type { ChatToolDefinition, ChatTurn } from './ai/types.ts';

export interface ModelThreadMeta {
  jobId: string;
  turnId: string;
  phase: 'think' | 'finalize';
  callId: string;
  inputId: string;
  outputId: string;
}

interface ModelThreadRequest {
  type: 'stream';
  requestId: string;
  meta: ModelThreadMeta;
  options: {
    settings: AiSettings;
    messages: ChatTurn[];
    disableThinking: boolean;
    tools?: ChatToolDefinition[];
    toolChoice?: 'auto' | 'none' | 'required';
    context?: AiCallContext;
  };
}

interface ModelThreadAbort {
  type: 'abort';
  requestId: string;
}

type ModelThreadIncoming = ModelThreadRequest | ModelThreadAbort;

const controllers = new Map<string, AbortController>();

function annotateToolCalls(calls: ChatToolCall[], meta: ModelThreadMeta): ChatToolCall[] {
  return calls.map((call, index) => ({
    ...call,
    index,
    callNo: `${meta.callId}:tool:${index + 1}`,
  }));
}

if (!parentPort) {
  throw new Error('discussion-model-thread must run as a worker thread');
}
const port = parentPort;

port.on('message', async (message: unknown) => {
  const input = message as ModelThreadIncoming;
  if (!input || typeof input.type !== 'string') return;

  if (input.type === 'abort') {
    const controller = controllers.get(input.requestId);
    if (controller && !controller.signal.aborted) controller.abort('worker-abort');
    return;
  }

  if (input.type !== 'stream') return;

  const { requestId, meta, options } = input;
  const controller = new AbortController();
  controllers.set(requestId, controller);

  let seq = 0;
  let outputChars = 0;

  port.postMessage({
    type: 'input',
    requestId,
    meta,
    messageCount: options.messages.length,
    at: Date.now(),
  });

  try {
    const result = await streamChat({
      settings: options.settings,
      messages: options.messages,
      signal: controller.signal,
      disableThinking: options.disableThinking,
      tools: options.tools,
      toolChoice: options.toolChoice,
      context: options.context,
      recordCalls: false,
      onReasoning: (text) => {
        seq += 1;
        port.postMessage({
          type: 'delta',
          requestId,
          stream: 'reasoning',
          seq,
          text,
          at: Date.now(),
        });
      },
      onDelta: (text) => {
        seq += 1;
        outputChars += text.length;
        port.postMessage({
          type: 'delta',
          requestId,
          stream: 'text',
          seq,
          text,
          at: Date.now(),
        });
      },
    });

    result.toolCalls = annotateToolCalls(result.toolCalls, meta);
    port.postMessage({
      type: 'done',
      requestId,
      meta,
      result,
      outputChars,
      deltaSeq: seq,
      at: Date.now(),
    });
  } catch (error) {
    port.postMessage({
      type: 'error',
      requestId,
      meta,
      error: error instanceof Error ? error.message : String(error),
      at: Date.now(),
    });
  } finally {
    controllers.delete(requestId);
  }
});
