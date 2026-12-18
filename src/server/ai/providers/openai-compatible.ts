import type { AiSettings } from '../settings.ts';
import type {
  AssistantMessage,
  ChatToolCall,
  ModelRef,
  ProviderAdapter,
  ChatRequest,
} from '../types.ts';
import { readError, requestHeaders, sseLines } from '../transport.ts';

function extraBody(settings: AiSettings, disableThinking: boolean): Record<string, unknown> {
  if (!disableThinking) return {};
  const local = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(settings.baseUrl);
  return local
    ? { think: false, reasoning_effort: 'none' }
    : { reasoning_effort: 'none', enable_thinking: false };
}

export const openAICompatibleAdapter: ProviderAdapter = {
  api: 'openai-completions',

  async complete(model: ModelRef, request: ChatRequest): Promise<AssistantMessage> {
    const base = model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const settings = {
      baseUrl: model.baseUrl,
      apiKey: model.apiKey,
      maxOutputTokens: model.maxTokens ?? -1,
      contextBudget: model.contextTokens,
      model: model.model,
    } as AiSettings;

    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: requestHeaders(settings),
      signal: request.signal,
      body: JSON.stringify({
        model: model.model,
        messages: request.messages,
        stream: false,
        ...(model.maxTokens === null ? {} : { max_tokens: model.maxTokens }),
        ...extraBody(settings, model.disableThinking),
      }),
    });

    if (!res.ok) throw new Error(await readError(res));
    const json = await res.json();
    const message = json?.choices?.[0]?.message;
    const content = message?.content;
    const reasoning = message?.reasoning;
    const text =
      typeof content === 'string' && content.trim()
        ? content
        : typeof reasoning === 'string'
          ? reasoning
          : '';
    return {
      text,
      reasoning: '',
      usage: json?.usage
        ? {
            promptTokens: Number(json.usage.prompt_tokens ?? 0),
            completionTokens: Number(json.usage.completion_tokens ?? 0),
          }
        : {},
      stopReason: 'stop',
      toolCalls: [],
    };
  },

  async stream(model: ModelRef, request: ChatRequest): Promise<AssistantMessage> {
    const base = model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const settings = {
      baseUrl: model.baseUrl,
      apiKey: model.apiKey,
      maxOutputTokens: model.maxTokens ?? -1,
      contextBudget: model.contextTokens,
      model: model.model,
    } as AiSettings;

    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: requestHeaders(settings),
      signal: request.signal,
      body: JSON.stringify({
        model: model.model,
        messages: request.messages,
        stream: true,
        stream_options: { include_usage: true },
        ...(model.maxTokens === null ? {} : { max_tokens: model.maxTokens }),
        ...(request.tools?.length
          ? { tools: request.tools, tool_choice: request.toolChoice ?? 'auto' }
          : {}),
        ...extraBody(settings, model.disableThinking),
      }),
    });

    if (!res.ok || !res.body) throw new Error(await readError(res));

    let text = '';
    let reasoning = '';
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let truncated = false;
    let sawDone = false;
    const toolCalls: ChatToolCall[] = [];

    request.onEvent?.({ type: 'start' });

    for await (const frame of sseLines(res)) {
      if (frame.event === 'done') {
        sawDone = true;
        break;
      }
      if (!frame.data || frame.data === '[DONE]') continue;

      let json: Record<string, any>;
      try {
        json = JSON.parse(frame.data);
      } catch {
        continue;
      }

      const choice = json?.choices?.[0];
      const delta = choice?.delta;

      const think: string | undefined = delta?.reasoning ?? delta?.reasoning_content;
      if (think) {
        reasoning += think;
        request.onEvent?.({ type: 'thinking_delta', delta: think });
      }

      const piece: string | undefined = delta?.content;
      if (piece) {
        text += piece;
        request.onEvent?.({ type: 'text_delta', delta: piece });
      }

      const deltas = Array.isArray(delta?.tool_calls) ? delta.tool_calls : [];
      for (const callDelta of deltas) {
        const index = Number(callDelta?.index ?? 0);
        const existing = toolCalls[index] ?? {
          id: `call_${index}`,
          type: 'function',
          function: { name: '', arguments: '' },
        };

        if (callDelta?.id) existing.id = String(callDelta.id);
        if (callDelta?.function?.name) existing.function.name += String(callDelta.function.name);
        if (callDelta?.function?.arguments) {
          existing.function.arguments += String(callDelta.function.arguments);
        }
        toolCalls[index] = existing;
        request.onEvent?.({ type: 'toolcall_delta', index, delta: callDelta?.function?.arguments ?? '' });
      }

      if (choice?.finish_reason === 'length') truncated = true;
      if (json?.usage) {
        promptTokens = Number(json.usage.prompt_tokens ?? promptTokens ?? 0);
        completionTokens = Number(json.usage.completion_tokens ?? completionTokens ?? 0);
      }
    }

    for (const [index, toolCall] of toolCalls.entries()) {
      request.onEvent?.({ type: 'toolcall_end', index, toolCall });
    }

    const message: AssistantMessage = {
      text,
      reasoning,
      usage: {
        promptTokens,
        completionTokens,
      },
      stopReason: truncated ? 'length' : sawDone ? 'stop' : 'incomplete',
      toolCalls,
    };
    request.onEvent?.({ type: 'done', message });
    return message;
  },
};
