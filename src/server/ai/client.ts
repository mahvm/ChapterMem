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
 * 本地 Ollama 专用参数。
 * 只在「不需要给用户看思考过程」的内部任务（摘要、标题等）里关闭思考，
 * 对话本身保留思考，由前端以浅色折叠块展示。
 */
function extraBody(
  settings: AiSettings,
  disableThinking: boolean,
): Record<string, unknown> {
  if (!disableThinking) return {};
  const local = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(settings.baseUrl);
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
  /** 正文增量 */
  onDelta?: (text: string) => void;
  /** 思考过程增量（Ollama 的 reasoning / DeepSeek 的 reasoning_content） */
  onReasoning?: (text: string) => void;
}): Promise<{ text: string; reasoning: string; usage: AiUsage }> {
  const { settings, messages, signal, onDelta, onReasoning } = options;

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
      // 对话保留思考过程，前端会以浅色折叠块展示
      ...extraBody(settings, false),
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(await readError(res));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let reasoning = '';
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
        return { text, reasoning, usage };
      }

      try {
        const json = JSON.parse(payload);
        const delta = json?.choices?.[0]?.delta;

        // 思考增量：Ollama 用 reasoning，DeepSeek 用 reasoning_content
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

  return { text, reasoning, usage };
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
      // 内部任务（摘要、标题）不需要思考过程，直接给结果
      ...extraBody(options.settings, true),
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
