import type { AiSettings } from './settings.ts';
import { recordAiCall, type AiCallStatus, type AiUsageSource } from './records.ts';

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: ChatToolCall[];
}

/** 服务商文件接口返回的编号 */
export interface ProviderFile {
  id: string;
  filename: string;
  bytes: number;
}

/**
 * 按参考客户端的方式，把文件上传到服务商文件接口。
 * 走 Anthropic 兼容的 /anthropic/v1/files，purpose=user_data。
 */
export async function uploadProviderFile(options: {
  settings: AiSettings;
  filename: string;
  content: string;
}): Promise<ProviderFile> {
  const { settings, filename, content } = options;
  const bytes = new TextEncoder().encode(content);
  const form = new FormData();
  form.append('purpose', 'user_data');
  form.append('file', new Blob([bytes], { type: 'text/plain' }), filename);

  const res = await fetch(`${originOf(settings.baseUrl)}/anthropic/v1/files`, {
    method: 'POST',
    headers: {
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}`, 'x-api-key': settings.apiKey } : {}),
      'anthropic-beta': 'files-api-2025-04-14',
    },
    body: form,
  });

  if (!res.ok) throw new Error(await readError(res));

  const json = await res.json();
  return {
    id: String(json?.id ?? ''),
    filename: String(json?.filename ?? filename),
    bytes: Number(json?.size_bytes ?? bytes.byteLength),
  };
}

export interface AiUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export type AiCallContext = {
  scene?: string;
  agentId?: string | null;
  agentName?: string | null;
  bookId?: string | null;
  chapterId?: number | null;
};

function usageSource(usage: AiUsage): AiUsageSource {
  return typeof usage.promptTokens === 'number' || typeof usage.completionTokens === 'number'
    ? 'reported'
    : 'unavailable';
}

function messagePreview(messages: ChatTurn[]): string {
  const lastUser = [...messages].reverse().find((turn) => turn.role === 'user');
  return (lastUser?.content ?? '').slice(0, 2000);
}

async function recordCall(
  options: {
    settings: AiSettings;
    messages: ChatTurn[];
    context: AiCallContext;
    startedAt: number;
    status: AiCallStatus;
    usage: AiUsage;
    output?: string;
    errorMsg?: string;
  },
): Promise<void> {
  await recordAiCall({
    scene: options.context.scene ?? 'AI 请求',
    agentId: options.context.agentId ?? null,
    agentName: options.context.agentName ?? '未指定智能体',
    status: options.status,
    modelCode: options.settings.model,
    modelName: options.settings.model,
    inputTokens: options.usage.promptTokens ?? 0,
    outputTokens: options.usage.completionTokens ?? 0,
    usageSource: options.status === 'success' ? usageSource(options.usage) : 'unavailable',
    durationMs: Date.now() - options.startedAt,
    errorMsg: options.errorMsg,
    bookId: options.context.bookId ?? null,
    chapterId: options.context.chapterId ?? null,
    inputPreview: messagePreview(options.messages),
    outputPreview: options.output?.slice(0, 2000),
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface StreamResult {
  text: string;
  reasoning: string;
  usage: AiUsage;
  /** 是否因为达到输出上限而被截断 */
  truncated: boolean;
  /** 上游流没有正常结束（没收到结束标记就断了） */
  incomplete: boolean;
  /** 模型发起的标准工具调用 */
  toolCalls: ChatToolCall[];
}

/**
 * 输出上限（token）。思考模型会把思考也算进去，
 * 给得太小会出现「思考到一半就被切断、正文为空」。
 */
const COMPLETE_MAX_TOKENS = 2048;

/**
 * 单次生成上限。
 * 返回 null 表示不限制，由模型自己决定停在哪里（配置值 <= 0 时为不限制）。
 */
function chatTokenLimit(settings: AiSettings): number | null {
  const value = Number(settings.maxOutputTokens ?? -1);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(65536, Math.max(256, Math.round(value)));
}

/**
 * 本地 Ollama 的上下文窗口。
 * Ollama 默认以 4096 加载模型，思考内容很容易占满；
 * 走原生接口可以按请求指定 num_ctx，让它用更大的上下文重新加载模型。
 */
const OLLAMA_NUM_CTX = 32768;

function ollamaNumCtx(settings: AiSettings): number {
  const configured = Number(settings.contextBudget);
  if (!Number.isFinite(configured)) return OLLAMA_NUM_CTX;
  return Math.max(2048, Math.min(2_000_000, Math.floor(configured)));
}

function originOf(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

function headers(settings: AiSettings): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.apiKey) h.Authorization = `Bearer ${settings.apiKey}`;
  return h;
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  if (!text) return `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(text);
    return parsed?.error?.message ?? parsed?.message ?? text.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

/** 云端 / 通用服务商：OpenAI 兼容协议；本地 Ollama 额外关闭思考（仅内部任务） */
function extraBody(settings: AiSettings, disableThinking: boolean): Record<string, unknown> {
  if (!disableThinking) return {};
  const local = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(settings.baseUrl);

  // 本地 Ollama 用 think 关；云端用通用字段，未知字段一般会被忽略
  return local
    ? { think: false, reasoning_effort: 'none' }
    : { reasoning_effort: 'none', enable_thinking: false };
}

/* ------------------------------------------------------------------ */
/* 传输层探测：本地 Ollama 走原生接口，其余走 OpenAI 兼容接口           */
/* ------------------------------------------------------------------ */

let ollamaProbe: { origin: string; ok: boolean } | null = null;

async function isOllamaNative(settings: AiSettings): Promise<boolean> {
  const origin = originOf(settings.baseUrl);
  if (!/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(origin)) return false;
  if (ollamaProbe?.origin === origin) return ollamaProbe.ok;

  try {
    const res = await fetch(`${origin}/api/version`, {
      signal: AbortSignal.timeout(1500),
    });
    const json = res.ok ? await res.json().catch(() => null) : null;
    const ok = Boolean(json?.version);
    ollamaProbe = { origin, ok };
    return ok;
  } catch {
    ollamaProbe = { origin, ok: false };
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Anthropic 兼容协议：普通客户端模式，用 file_id 引用文件             */
/* ------------------------------------------------------------------ */

export async function streamChatWithFiles(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  /** 服务商 Files API 返回的文件编号 */
  fileIds: string[];
  signal?: AbortSignal;
  disableThinking?: boolean;
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
  context?: AiCallContext;
  /** 子进程调用时关闭，统一由主进程按 IPC 回传结果记账。 */
  recordCalls?: boolean;
}): Promise<StreamResult> {
  const startedAt = Date.now();
  try {
    const result = await streamChatWithFilesCore(options);
    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'success',
        usage: result.usage,
        output: result.text || result.reasoning,
      });
    }
    return result;
  } catch (error) {
    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'error',
        usage: {},
        errorMsg: errorMessage(error),
      });
    }
    throw error;
  }
}

async function streamChatWithFilesCore(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  fileIds: string[];
  signal?: AbortSignal;
  disableThinking?: boolean;
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
}): Promise<StreamResult> {
  const { settings, messages, fileIds, signal, onDelta, onReasoning } = options;

  const system = messages
    .filter((turn) => turn.role === 'system')
    .map((turn) => turn.content)
    .join('\n\n');

  const history = messages.filter((turn) => turn.role !== 'system');
  const chatMessages = history.map((turn, index) => {
    const isLastUser = index === history.length - 1 && turn.role === 'user' && fileIds.length > 0;

    if (!isLastUser) {
      return { role: turn.role, content: turn.content };
    }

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

  const headersWithKey: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}`, 'x-api-key': settings.apiKey } : {}),
  };
  if (fileIds.length > 0) {
    headersWithKey['anthropic-beta'] = 'files-api-2025-04-14';
  }

  const res = await fetch(`${originOf(settings.baseUrl)}/anthropic/v1/messages`, {
    method: 'POST',
    headers: headersWithKey,
    signal,
    body: JSON.stringify({
      model: settings.model,
      system,
      messages: chatMessages,
      thinking: { type: options.disableThinking ? 'disabled' : 'enabled' },
      stream: true,
    }),
  });

  if (!res.ok || !res.body) throw new Error(await readError(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let reasoning = '';
  let usage: AiUsage = {};
  let truncated = false;
  let sawStop = false;
  let eventName = '';

  const handleEvent = (name: string, data: string) => {
    if (!data.trim() || data === '[DONE]') return;
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }

    if (name === 'error' || json?.type === 'error') {
      const error = json?.error as { message?: string } | undefined;
      throw new Error(error?.message ?? data.slice(0, 300));
    }

    if (json?.type === 'message_start' || name === 'message_start') {
      const message = json?.message as { usage?: Record<string, unknown> } | undefined;
      if (message?.usage) {
        usage = {
          promptTokens: Number(message.usage.input_tokens ?? 0),
          completionTokens: Number(message.usage.output_tokens ?? 0),
        };
      }
      return;
    }

    if (json?.type === 'content_block_delta') {
      const delta = json?.delta as { type?: string; text?: string; thinking?: string } | undefined;
      if (delta?.type === 'text_delta' && delta.text) {
        text += delta.text;
        onDelta?.(delta.text);
      } else if (delta?.type === 'thinking_delta' && delta.thinking) {
        reasoning += delta.thinking;
        onReasoning?.(delta.thinking);
      }
      return;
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
      return;
    }

    if (json?.type === 'message_stop' || name === 'message_stop') {
      sawStop = true;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);

      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
        continue;
      }
      if (!line.startsWith('data:')) continue;

      handleEvent(eventName || (() => {
        try {
          return String(JSON.parse(line.slice(5).trim())?.type ?? '');
        } catch {
          return '';
        }
      })(), line.slice(5).trim());
      eventName = '';
    }
  }

  const result = { text, reasoning, usage, truncated, incomplete: !sawStop, toolCalls: [] };
  // 内部核心函数不直接持有 context，由外层 streamChatWithFiles 记录。
  return result;
}

/* ------------------------------------------------------------------ */
/* 流式对话                                                           */
/* ------------------------------------------------------------------ */

export async function streamChat(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
  /** true 时本次请求不产出思考内容 */
  disableThinking?: boolean;
  tools?: ChatToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
  context?: AiCallContext;
  /** 子进程调用时关闭，统一由主进程按 IPC 回传结果记账。 */
  recordCalls?: boolean;
}): Promise<StreamResult> {
  const startedAt = Date.now();
  try {
    const result = await (await isOllamaNative(options.settings)
      ? streamOllama(options)
      : streamOpenAI(options));

    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'success',
        usage: result.usage,
        output: result.text || result.reasoning,
      });
    }
    return result;
  } catch (error) {
    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'error',
        usage: {},
        errorMsg: errorMessage(error),
      });
    }
    throw error;
  }
}

async function streamOpenAI(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
  disableThinking?: boolean;
  tools?: ChatToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
}): Promise<StreamResult> {
  const { settings, messages, signal, onDelta, onReasoning } = options;

  const limit = chatTokenLimit(settings);

  const res = await fetch(`${originOf(settings.baseUrl)}/v1/chat/completions`, {
    method: 'POST',
    headers: headers(settings),
    signal,
    body: JSON.stringify({
      model: settings.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      // 不限制时不传 max_tokens，交给模型自己收尾
      ...(limit === null ? {} : { max_tokens: limit }),
      ...(options.tools?.length
        ? { tools: options.tools, tool_choice: options.toolChoice ?? 'auto' }
        : {}),
      ...extraBody(settings, options.disableThinking ?? false),
    }),
  });

  if (!res.ok || !res.body) throw new Error(await readError(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let reasoning = '';
  let usage: AiUsage = {};
  let truncated = false;
  let sawDone = false;
  const toolCalls: ChatToolCall[] = [];

  const finish = (): StreamResult => ({
    text,
    reasoning,
    usage,
    truncated,
    incomplete: !sawDone,
    toolCalls,
  });

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);

      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        sawDone = true;
        return finish();
      }

      try {
        const json = JSON.parse(payload);
        const choice = json?.choices?.[0];
        const delta = choice?.delta;

        const think: string | undefined = delta?.reasoning ?? delta?.reasoning_content;
        if (think) {
          reasoning += think;
          onReasoning?.(think);
        }

        const piece: string | undefined = delta?.content;
        if (piece) {
          text += piece;
          onDelta?.(piece);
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
        }

        if (choice?.finish_reason === 'length') truncated = true;

        if (json?.usage) {
          usage = {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
          };
        }
      } catch {
        // 忽略无法解析的帧（心跳等）
      }
    }
  }

  return finish();
}

/**
 * Ollama 原生流式接口。
 * 它支持按请求传 num_ctx / num_predict，能突破默认 4096 上下文，
 * 避免思考把窗口占满导致正文为空。
 */
async function streamOllama(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
  disableThinking?: boolean;
  tools?: ChatToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
}): Promise<StreamResult> {
  const { settings, messages, signal, onDelta, onReasoning } = options;
  const limit = chatTokenLimit(settings);

  const res = await fetch(`${originOf(settings.baseUrl)}/api/chat`, {
    method: 'POST',
    headers: headers(settings),
    signal,
    body: JSON.stringify({
      model: settings.model,
      messages,
      stream: true,
      think: !(options.disableThinking ?? false),
      // Ollama 用 -1 表示不限制
      options: { num_ctx: ollamaNumCtx(options.settings), num_predict: limit ?? -1 },
      ...(options.tools?.length ? { tools: options.tools } : {}),
    }),
  });

  if (!res.ok || !res.body) throw new Error(await readError(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let reasoning = '';
  let usage: AiUsage = {};
  let truncated = false;
  const toolCalls: ChatToolCall[] = [];

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;

      try {
        const json = JSON.parse(line);
        const message = json.message;

        if (message?.thinking) {
          reasoning += message.thinking;
          onReasoning?.(message.thinking);
        }
        if (message?.content) {
          text += message.content;
          onDelta?.(message.content);
        }

        const callDeltas = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
        for (const [index, call] of callDeltas.entries()) {
          const fn = call?.function ?? {};
          toolCalls[index] = {
            id: String(call?.id ?? `call_${index}`),
            type: 'function',
            function: {
              name: String(fn.name ?? ''),
              arguments:
                typeof fn.arguments === 'string'
                  ? fn.arguments
                  : JSON.stringify(fn.arguments ?? {}),
            },
          };
        }

        if (json.done) {
          // Ollama 在「思考把额度耗尽」时会把 done_reason 报成 stop，
          // 所以额外用 eval_count 是否逼近上限来兜底判断截断。
          const evalCount = Number(json.eval_count ?? 0);
          truncated =
            json.done_reason === 'length' ||
            (limit !== null && evalCount > 0 && evalCount >= limit - 8);

          usage = {
            promptTokens: json.prompt_eval_count,
            completionTokens: json.eval_count,
          };
          return { text, reasoning, usage, truncated, incomplete: false, toolCalls };
        }
      } catch {
        // 忽略坏行
      }
    }
  }

  // 没收到 done 就结束：上游连接被切断
  return { text, reasoning, usage, truncated, incomplete: true, toolCalls: [] };
}

/* ------------------------------------------------------------------ */
/* 非流式（摘要、标题等内部任务）                                      */
/* ------------------------------------------------------------------ */

export async function completeChat(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
  /** 输出上限，默认 2048；长文本任务（如章节浓缩）需要调大 */
  maxTokens?: number;
  /** 是否禁用思考，默认 true（内部任务不需要思考过程） */
  disableThinking?: boolean;
  context?: AiCallContext;
  recordCalls?: boolean;
}): Promise<string> {
  const startedAt = Date.now();
  try {
    const result = await completeChatCore(options);
    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'success',
        usage: result.usage,
        output: result.text,
      });
    }
    return result.text;
  } catch (error) {
    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'error',
        usage: {},
        errorMsg: errorMessage(error),
      });
    }
    throw error;
  }
}

async function completeChatCore(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
  maxTokens?: number;
  disableThinking?: boolean;
}): Promise<{ text: string; usage: AiUsage }> {
  const effective = options.maxTokens ?? options.settings.maxOutputTokens ?? -1;
  const limit = effective <= 0 ? null : Math.min(65536, Math.max(256, Math.round(effective)));
  const disableThinking = options.disableThinking ?? true;

  if (await isOllamaNative(options.settings)) {
    const res = await fetch(`${originOf(options.settings.baseUrl)}/api/chat`, {
      method: 'POST',
      headers: headers(options.settings),
      signal: options.signal,
      body: JSON.stringify({
        model: options.settings.model,
        messages: options.messages,
        stream: false,
        think: !disableThinking,
        ...(limit === null ? {} : { options: { num_ctx: ollamaNumCtx(options.settings), num_predict: limit } }),
      }),
    });

    if (!res.ok) throw new Error(await readError(res));

    const json = await res.json();
    const message = json?.message;
    const content = typeof message?.content === 'string' ? message.content : '';
    const usage: AiUsage = {
      promptTokens: Number(json?.prompt_eval_count ?? 0),
      completionTokens: Number(json?.eval_count ?? 0),
    };
    const text = content.trim() ? content : (typeof message?.thinking === 'string' ? message.thinking : '');
    return { text, usage };
  }

  const res = await fetch(`${originOf(options.settings.baseUrl)}/v1/chat/completions`, {
    method: 'POST',
    headers: headers(options.settings),
    signal: options.signal,
    body: JSON.stringify({
      model: options.settings.model,
      messages: options.messages,
      stream: false,
      ...(limit === null ? {} : { max_tokens: limit }),
      ...extraBody(options.settings, disableThinking),
    }),
  });

  if (!res.ok) throw new Error(await readError(res));

  const json = await res.json();
  const message = json?.choices?.[0]?.message;
  const content = message?.content;
  const usage: AiUsage = json?.usage
    ? {
        promptTokens: Number(json.usage.prompt_tokens ?? 0),
        completionTokens: Number(json.usage.completion_tokens ?? 0),
      }
    : {};
  const reasoning = message?.reasoning;
  const text =
    typeof content === 'string' && content.trim()
      ? content
      : typeof reasoning === 'string'
        ? reasoning
        : '';
  return { text, usage };
}
