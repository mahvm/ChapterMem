import type {
  AssistantMessage,
  ChatToolCall,
  ChatRequest,
  ModelRef,
  ProviderAdapter,
} from '../types.ts';
import { ndjsonLines, readError, requestHeaders } from '../transport.ts';

export const ollamaNativeAdapter: ProviderAdapter = {
  api: 'ollama-native',

  async complete(model: ModelRef, request: ChatRequest): Promise<AssistantMessage> {
    const base = model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: requestHeaders({
        baseUrl: model.baseUrl,
        model: model.model,
        apiKey: model.apiKey,
        contextBudget: model.contextTokens,
        maxOutputTokens: model.maxTokens ?? -1,
        taskThinking: !model.disableThinking,
      }),
      signal: request.signal,
      body: JSON.stringify({
        model: model.model,
        messages: request.messages,
        stream: false,
        think: !model.disableThinking,
        ...(model.maxTokens === null
          ? {}
          : { options: { num_ctx: model.contextTokens, num_predict: model.maxTokens } }),
      }),
    });

    if (!res.ok) throw new Error(await readError(res));
    const json = await res.json();
    const message = json?.message;
    const content = typeof message?.content === 'string' ? message.content : '';
    const text = content.trim()
      ? content
      : typeof message?.thinking === 'string'
        ? message.thinking
        : '';
    return {
      text,
      reasoning: '',
      usage: {
        promptTokens: Number(json?.prompt_eval_count ?? 0),
        completionTokens: Number(json?.eval_count ?? 0),
      },
      stopReason: 'stop',
      toolCalls: [],
    };
  },

  async stream(model: ModelRef, request: ChatRequest): Promise<AssistantMessage> {
    const base = model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: requestHeaders({
        baseUrl: model.baseUrl,
        model: model.model,
        apiKey: model.apiKey,
        contextBudget: model.contextTokens,
        maxOutputTokens: model.maxTokens ?? -1,
        taskThinking: !model.disableThinking,
      }),
      signal: request.signal,
      body: JSON.stringify({
        model: model.model,
        messages: request.messages,
        stream: true,
        think: !model.disableThinking,
        options: {
          num_ctx: model.contextTokens,
          num_predict: model.maxTokens ?? -1,
        },
        ...(request.tools?.length ? { tools: request.tools } : {}),
      }),
    });

    if (!res.ok || !res.body) throw new Error(await readError(res));

    let text = '';
    let reasoning = '';
    let usage: AssistantMessage['usage'] = {};
    let truncated = false;
    let sawDone = false;
    const toolCalls: ChatToolCall[] = [];

    request.onEvent?.({ type: 'start' });

    for await (const json of ndjsonLines(res)) {
      const message = json.message as Record<string, unknown> | undefined;

      if (typeof message?.thinking === 'string' && message.thinking) {
        reasoning += message.thinking;
        request.onEvent?.({ type: 'thinking_delta', delta: message.thinking });
      }
      if (typeof message?.content === 'string' && message.content) {
        text += message.content;
        request.onEvent?.({ type: 'text_delta', delta: message.content });
      }

      const callDeltas = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
      for (const [index, raw] of callDeltas.entries()) {
        const call = (raw ?? {}) as Record<string, any>;
        const fn = call.function ?? {};
        toolCalls[index] = {
          id: String(call.id ?? `call_${index}`),
          type: 'function',
          function: {
            name: String(fn.name ?? ''),
            arguments:
              typeof fn.arguments === 'string'
                ? fn.arguments
                : JSON.stringify(fn.arguments ?? {}),
          },
        };
        request.onEvent?.({
          type: 'toolcall_end',
          index,
          toolCall: toolCalls[index],
        });
      }

      if (json.done) {
        sawDone = true;
        const evalCount = Number(json.eval_count ?? 0);
        truncated =
          json.done_reason === 'length' ||
          (model.maxTokens !== null && evalCount > 0 && evalCount >= model.maxTokens - 8);
        usage = {
          promptTokens: json.prompt_eval_count as number | undefined,
          completionTokens: json.eval_count as number | undefined,
        };
        break;
      }
    }

    const message: AssistantMessage = {
      text,
      reasoning,
      usage,
      stopReason: truncated ? 'length' : sawDone ? 'stop' : 'incomplete',
      toolCalls,
    };
    request.onEvent?.({ type: 'done', message });
    return message;
  },
};
