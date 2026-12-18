import type { AiSettings } from './settings.ts';
import { recordAiCall, type AiCallStatus, type AiUsageSource } from './records.ts';
import { resolveAdapter } from './registry.ts';
import { resolveProviderApi } from './resolve-api.ts';
import { originOf, readError } from './transport.ts';
import type {
  AiUsage,
  AssistantMessage,
  ChatRequest,
  ChatToolCall,
  ChatToolDefinition,
  ChatTurn,
  ModelRef,
  ProviderApi,
  StreamResult,
} from './types.ts';

export type {
  AiUsage,
  ChatToolCall,
  ChatToolDefinition,
  ChatTurn,
  StreamResult,
} from './types.ts';

/** 服务商文件接口返回的编号 */
export interface ProviderFile {
  id: string;
  filename: string;
  bytes: number;
}

/** 调用来源；worker 不直接写库，统一由主进程记账。 */
export type AiCallContext = {
  scene?: string;
  agentId?: string | null;
  agentName?: string | null;
  bookId?: string | null;
  chapterId?: number | null;
};

/** 按参考客户端的方式，把文件上传到服务商文件接口。 */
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
      ...(settings.apiKey
        ? { Authorization: `Bearer ${settings.apiKey}`, 'x-api-key': settings.apiKey }
        : {}),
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

function usageSource(usage: AiUsage): AiUsageSource {
  return typeof usage.promptTokens === 'number' || typeof usage.completionTokens === 'number'
    ? 'reported'
    : 'unavailable';
}

function messagePreview(messages: ChatTurn[]): string {
  const lastUser = [...messages].reverse().find((turn) => turn.role === 'user');
  return (lastUser?.content ?? '').slice(0, 2000);
}

async function recordCall(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  context: AiCallContext;
  startedAt: number;
  status: AiCallStatus;
  usage: AiUsage;
  output?: string;
  errorMsg?: string;
}): Promise<void> {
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

function chatTokenLimit(settings: AiSettings): number | null {
  const value = Number(settings.maxOutputTokens ?? -1);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(65536, Math.max(256, Math.round(value)));
}

function ollamaNumCtx(settings: AiSettings): number {
  const configured = Number(settings.contextBudget);
  if (!Number.isFinite(configured)) return 32768;
  return Math.max(2048, Math.min(2_000_000, Math.floor(configured)));
}

function buildModelRef(
  settings: AiSettings,
  api: ProviderApi,
  options: { maxTokens?: number | null; disableThinking?: boolean },
): ModelRef {
  const value = options.maxTokens === undefined ? chatTokenLimit(settings) : options.maxTokens;
  return {
    api,
    model: settings.model,
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    maxTokens: value === undefined ? null : value,
    contextTokens: ollamaNumCtx(settings),
    disableThinking: options.disableThinking ?? false,
  };
}

function toStreamResult(message: AssistantMessage): StreamResult {
  return {
    text: message.text,
    reasoning: message.reasoning,
    usage: message.usage,
    stopReason: message.stopReason,
    truncated: message.stopReason === 'length',
    incomplete: message.stopReason === 'incomplete',
    toolCalls: message.toolCalls,
  };
}

function buildRequest(options: {
  messages: ChatTurn[];
  signal?: AbortSignal;
  tools?: ChatToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
}): ChatRequest {
  return {
    messages: options.messages,
    signal: options.signal,
    tools: options.tools,
    toolChoice: options.toolChoice,
    onEvent: (event) => {
      if (event.type === 'text_delta') options.onDelta?.(event.delta);
      else if (event.type === 'thinking_delta') options.onReasoning?.(event.delta);
    },
  };
}

async function dispatch(
  settings: AiSettings,
  api: ProviderApi,
  request: ChatRequest,
  options: { maxTokens?: number | null; disableThinking?: boolean; fileIds?: string[] },
): Promise<AssistantMessage> {
  const adapter = resolveAdapter(api);
  const model = buildModelRef(settings, api, options);
  return adapter.stream(model, {
    ...request,
    ...(request as ChatRequest & { fileIds?: string[] }).fileIds
      ? { fileIds: (request as ChatRequest & { fileIds?: string[] }).fileIds }
      : {},
  } as ChatRequest & { fileIds?: string[] });
}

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
  recordCalls?: boolean;
}): Promise<StreamResult> {
  const startedAt = Date.now();
  try {
    const request = {
      ...buildRequest(options),
      fileIds: options.fileIds,
    } as ChatRequest & { fileIds: string[] };
    const message = await dispatch(options.settings, 'anthropic-messages', request, {
      maxTokens: null,
      disableThinking: options.disableThinking ?? false,
      fileIds: options.fileIds,
    });
    const result = toStreamResult(message);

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
    const api = await resolveProviderApi(options.settings);
    const message = await dispatch(options.settings, api, buildRequest(options), {
      disableThinking: options.disableThinking ?? false,
    });
    const result = toStreamResult(message);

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
    const api = await resolveProviderApi(options.settings);
    const adapter = resolveAdapter(api);
    if (!adapter.complete) throw new Error(`当前 API 不支持非流式调用：${api}`);

    const effective = options.maxTokens ?? options.settings.maxOutputTokens ?? -1;
    const limit = effective <= 0 ? null : Math.min(65536, Math.max(256, Math.round(effective)));
    const message = await adapter.complete(
      buildModelRef(options.settings, api, {
        maxTokens: limit,
        disableThinking: options.disableThinking ?? true,
      }),
      buildRequest(options),
    );

    if (options.recordCalls !== false) {
      await recordCall({
        settings: options.settings,
        messages: options.messages,
        context: options.context ?? {},
        startedAt,
        status: options.signal?.aborted ? 'cancelled' : 'success',
        usage: message.usage,
        output: message.text,
      });
    }
    return message.text;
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
