import type {
  AssistantMessage,
  ChatRequest,
  ModelRef,
  ProviderAdapter,
} from '../types.ts';
import { readError, requestHeaders, sseLines } from '../transport.ts';

export const anthropicAdapter: ProviderAdapter = {
  api: 'anthropic-messages',

  async complete(model: ModelRef, request: ChatRequest): Promise<AssistantMessage> {
    const base = model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const system = request.messages
      .filter((turn) => turn.role === 'system')
      .map((turn) => turn.content)
      .join('\n\n');
    const messages = request.messages
      .filter((turn) => turn.role !== 'system')
      .map((turn) => ({ role: turn.role, content: turn.content }));

    const res = await fetch(`${base}/anthropic/v1/messages`, {
      method: 'POST',
      headers: {
        ...requestHeaders({
          baseUrl: model.baseUrl,
          apiKey: model.apiKey,
          contextBudget: model.contextTokens,
          maxOutputTokens: model.maxTokens ?? -1,
          model: model.model,
          taskThinking: !model.disableThinking,
        }),
        ...(model.apiKey ? { 'x-api-key': model.apiKey } : {}),
      },
      signal: request.signal,
      body: JSON.stringify({
        model: model.model,
        system,
        messages,
        max_tokens: model.maxTokens ?? 4096,
        thinking: { type: model.disableThinking ? 'disabled' : 'enabled' },
        stream: false,
      }),
    });

    if (!res.ok) throw new Error(await readError(res));
    const json = await res.json();
    const blocks = Array.isArray(json?.content) ? json.content : [];
    const text = blocks
      .filter((block: Record<string, unknown>) => block?.type === 'text')
      .map((block: Record<string, unknown>) => String(block.text ?? ''))
      .join('');
    const reasoning = blocks
      .filter((block: Record<string, unknown>) => block?.type === 'thinking')
      .map((block: Record<string, unknown>) => String(block.thinking ?? ''))
      .join('');

    return {
      text: text.trim() ? text : reasoning,
      reasoning: '',
      usage: json?.usage
        ? {
            promptTokens: Number(json.usage.input_tokens ?? 0),
            completionTokens: Number(json.usage.output_tokens ?? 0),
          }
        : {},
      stopReason: 'stop',
      toolCalls: [],
    };
  },

  async stream(
    model: ModelRef,
    request: ChatRequest & { fileIds?: string[] },
  ): Promise<AssistantMessage> {
    const base = model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const fileIds = request.fileIds ?? [];
    const system = request.messages
      .filter((turn) => turn.role === 'system')
      .map((turn) => turn.content)
      .join('\n\n');
    const history = request.messages.filter((turn) => turn.role !== 'system');

    const chatMessages = history.map((turn, index) => {
      const isLastUser = index === history.length - 1 && turn.role === 'user' && fileIds.length > 0;
      if (!isLastUser) return { role: turn.role, content: turn.content };

      return {
        role: 'user',
        content: [
          ...fileIds.map((id) => ({
            type: 'document',
            source: { type: 'file', file_id: id },
          })),
          { type: 'text', text: turn.content },
        ],
      };
    });

    const headers = {
      ...requestHeaders({
        baseUrl: model.baseUrl,
        apiKey: model.apiKey,
        contextBudget: model.contextTokens,
        maxOutputTokens: model.maxTokens ?? -1,
        model: model.model,
        taskThinking: !model.disableThinking,
      }),
      Accept: 'text/event-stream',
      ...(model.apiKey ? { 'x-api-key': model.apiKey } : {}),
      ...(fileIds.length ? { 'anthropic-beta': 'files-api-2025-04-14' } : {}),
    };

    const res = await fetch(`${base}/anthropic/v1/messages`, {
      method: 'POST',
      headers,
      signal: request.signal,
      body: JSON.stringify({
        model: model.model,
        system,
        messages: chatMessages,
        thinking: { type: model.disableThinking ? 'disabled' : 'enabled' },
        stream: true,
        ...(model.maxTokens === null ? {} : { max_tokens: model.maxTokens }),
      }),
    });

    if (!res.ok || !res.body) throw new Error(await readError(res));

    let text = '';
    let reasoning = '';
    let usage: AssistantMessage['usage'] = {};
    let truncated = false;
    let sawStop = false;

    request.onEvent?.({ type: 'start' });

    for await (const frame of sseLines(res)) {
      if (!frame.data || frame.data === '[DONE]') continue;

      let json: Record<string, any>;
      try {
        json = JSON.parse(frame.data);
      } catch {
        continue;
      }

      if (frame.event === 'error' || json?.type === 'error') {
        const error = json?.error as { message?: string } | undefined;
        throw new Error(error?.message ?? frame.data.slice(0, 300));
      }

      if (json?.type === 'message_start' || frame.event === 'message_start') {
        const message = json?.message as { usage?: Record<string, unknown> } | undefined;
        if (message?.usage) {
          usage = {
            promptTokens: Number(message.usage.input_tokens ?? 0),
            completionTokens: Number(message.usage.output_tokens ?? 0),
          };
        }
        continue;
      }

      if (json?.type === 'content_block_delta') {
        const delta = json?.delta as { type?: string; text?: string; thinking?: string } | undefined;
        if (delta?.type === 'text_delta' && delta.text) {
          text += delta.text;
          request.onEvent?.({ type: 'text_delta', delta: delta.text });
        } else if (delta?.type === 'thinking_delta' && delta.thinking) {
          reasoning += delta.thinking;
          request.onEvent?.({ type: 'thinking_delta', delta: delta.thinking });
        }
        continue;
      }

      if (json?.type === 'message_delta') {
        const delta = json?.delta as { stop_reason?: string } | undefined;
        if (delta?.stop_reason === 'max_tokens') truncated = true;
        const nextUsage = json?.usage as Record<string, unknown> | undefined;
        if (nextUsage) {
          usage = {
            promptTokens: Number(nextUsage.input_tokens ?? usage.promptTokens ?? 0),
            completionTokens: Number(nextUsage.output_tokens ?? usage.completionTokens ?? 0),
          };
        }
        continue;
      }

      if (json?.type === 'message_stop' || frame.event === 'message_stop') {
        sawStop = true;
      }
    }

    const message: AssistantMessage = {
      text,
      reasoning,
      usage,
      stopReason: truncated ? 'length' : sawStop ? 'stop' : 'incomplete',
      toolCalls: [],
    };
    request.onEvent?.({ type: 'done', message });
    return message;
  },
};
