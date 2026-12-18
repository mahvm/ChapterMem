import { parentPort } from 'node:worker_threads';
import { streamChat, type ChatToolCall } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';
import type { AiCallContext } from './ai/client.ts';
import type { ChatToolDefinition, ChatTurn } from './ai/types.ts';
import type { ModelCallMeta, ModelMessageEnvelope } from './discussion-model-protocol.ts';

export type ModelThreadMeta = ModelCallMeta;

interface ModelThreadRequest {
  type: 'stream';
  envelope: ModelMessageEnvelope;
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
  envelope: ModelMessageEnvelope;
}

type ModelThreadIncoming = ModelThreadRequest | ModelThreadAbort;

const controllers = new Map<string, AbortController>();
let outboundSeq = 0;

function envelope(requestId: string, direction: ModelMessageEnvelope['direction']): ModelMessageEnvelope {
  outboundSeq += 1;
  return {
    messageId: `${requestId}:msg:${outboundSeq}`,
    seq: outboundSeq,
    requestId,
    direction,
    at: Date.now(),
  };
}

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
  if (!input || typeof input.type !== 'string' || !input.envelope?.requestId) return;

  const requestId = input.envelope.requestId;

  if (input.type === 'abort') {
    const controller = controllers.get(requestId);
    if (controller && !controller.signal.aborted) controller.abort('worker-abort');
    return;
  }

  if (input.type !== 'stream') return;

  const { meta, options } = input;
  const controller = new AbortController();
  controllers.set(requestId, controller);

  let deltaSeq = 0;
  let outputChars = 0;

  port.postMessage({
    type: 'input',
    envelope: envelope(requestId, 'model-to-parent'),
    meta,
    messageCount: options.messages.length,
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
        deltaSeq += 1;
        port.postMessage({
          type: 'delta',
          envelope: envelope(requestId, 'model-to-parent'),
          deltaSeq,
          stream: 'reasoning',
          text,
        });
      },
      onDelta: (text) => {
        deltaSeq += 1;
        outputChars += text.length;
        port.postMessage({
          type: 'delta',
          envelope: envelope(requestId, 'model-to-parent'),
          deltaSeq,
          stream: 'text',
          text,
        });
      },
    });

    result.toolCalls = annotateToolCalls(result.toolCalls, meta);
    port.postMessage({
      type: 'done',
      envelope: envelope(requestId, 'model-to-parent'),
      meta,
      result,
      outputChars,
      deltaSeq,
    });
  } catch (error) {
    port.postMessage({
      type: 'error',
      envelope: envelope(requestId, 'model-to-parent'),
      meta,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    controllers.delete(requestId);
  }
});
