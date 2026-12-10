import type { AiSettings } from './settings.ts';

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiUsage {
  promptTokens?: number;
  completionTokens?: number;
}

function endpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

function headers(settings: AiSettings): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.apiKey) h.Authorization = `Bearer ${settings.apiKey}`;
  return h;
}

/**
 * 本地 Ollama 专用参数：关闭「思考」直接给答案。
 * 思考模型（如 qwen3 系列）在默认模式下会把内容放进 reasoning、content 为空。
 * 只对本地地址附加，避免云端服务因未知字段报错。
 */
function extraBody(settings: AiSettings): Record<string, unknown> {
  const local = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(settings.baseUrl);
  // reasoning_effort: 'none' 是 Ollama 较新版本真正关闭思考的开关；
  // 只发 think:false 时模型仍会把内容写进 reasoning，导致正文为空。
  return local ? { think: false, reasoning_effort: 'none' } : {};
}

/**
 * 输出上限。思考模型会把「思考」也算进这个额度，
 * 太小会导致正文为空（内容全被推理占满），所以给一个宽松值。
 */
const CHAT_MAX_TOKENS = 4096;
const COMPLETE_MAX_TOKENS = 2048;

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

/**
 * 流式对话。返回完整文本与用量。
 * 兼容 OpenAI / DeepSeek / Ollama / 通义 等所有 OpenAI 兼容服务。
 */
export async function streamChat(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}): Promise<{ text: string; usage: AiUsage }> {
  const { settings, messages, signal, onDelta } = options;

  const res = await fetch(endpoint(settings.baseUrl), {
    method: 'POST',
    headers: headers(settings),
    signal,
    body: JSON.stringify({
      model: settings.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: CHAT_MAX_TOKENS,
      ...extraBody(settings),
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(await readError(res));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let usage: AiUsage = {};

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
        return { text, usage };
      }

      try {
        const json = JSON.parse(payload);
        const delta = json?.choices?.[0]?.delta;
        const piece: string | undefined = delta?.content;
        if (piece) {
          text += piece;
          onDelta?.(piece);
        }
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

  return { text, usage };
}

/** 非流式对话，用于生成标题、压缩上下文等后台任务 */
export async function completeChat(options: {
  settings: AiSettings;
  messages: ChatTurn[];
  signal?: AbortSignal;
}): Promise<string> {
  const res = await fetch(endpoint(options.settings.baseUrl), {
    method: 'POST',
    headers: headers(options.settings),
    signal: options.signal,
    body: JSON.stringify({
      model: options.settings.model,
      messages: options.messages,
      stream: false,
      max_tokens: COMPLETE_MAX_TOKENS,
      ...extraBody(options.settings),
    }),
  });

  if (!res.ok) throw new Error(await readError(res));

  const json = await res.json();
  const message = json?.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  // 兜底：部分思考模型把结果放在 reasoning 里
  const reasoning = message?.reasoning;
  return typeof reasoning === 'string' ? reasoning : '';
}
