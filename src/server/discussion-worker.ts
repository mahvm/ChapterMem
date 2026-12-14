import {
  streamChat,
  type ChatToolCall,
  type ChatToolDefinition,
  type ChatTurn,
} from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';

export interface DiscussionSearchConfig {
  enabled: boolean;
  provider: string;
  endpoint: string;
  apiKey: string | null;
  maxResults: number;
}

export interface DiscussionWorkerJob {
  jobId: string;
  settings: AiSettings;
  agent: {
    id: string;
    name: string;
    description: string;
  };
  instruction: string[];
  files: { name: string; content: string }[];
  history: string;
  question: string;
  disableThinking: boolean;
  search: DiscussionSearchConfig;
}

export interface ToolEvent {
  name: string;
  summary: string;
  result: string;
  ok: boolean;
  durationMs: number;
  toolCallId?: string;
}

type WorkerState = 'idle' | 'running' | 'done' | 'error';

interface SlotState {
  jobId: string;
  status: WorkerState;
  buffer: string[];
  pending: string[];
  resultText: string;
  error: string | null;
  leased: boolean;
  released: boolean;
  reasoningTail: string;
  loopDetected: boolean;
  warning: string | null;
  toolEvents: ToolEvent[];
}

type WorkerIncoming =
  | { type: 'run'; job: DiscussionWorkerJob }
  | { type: 'poll'; jobId: string; cursor: number }
  | { type: 'grant'; jobId: string; cursor: number }
  | { type: 'abort'; jobId: string };

type WorkerOutgoing =
  | {
      type: 'poll_result';
      jobId: string;
      cursor: number;
      chunks: string[];
      status: WorkerState;
      text: string;
      error: string | null;
      warning: string | null;
      toolEvents: ToolEvent[];
    }
  | { type: 'leased_delta'; jobId: string; text: string }
  | {
      type: 'leased_end';
      jobId: string;
      status: 'done' | 'error';
      text: string;
      error: string | null;
      warning: string | null;
      toolEvents: ToolEvent[];
    }
  | { type: 'run_ack'; jobId: string };

const slots = new Map<string, SlotState>();
const controllers = new Map<string, AbortController>();

function send(message: WorkerOutgoing): void {
  if (process.send) process.send(message);
}

function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;

  for (const ch of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/.test(ch)) cjk += 1;
    else other += 1;
  }

  return cjk + Math.ceil(other / 4);
}

function truncateByBudget(text: string, budgetTokens: number): string {
  if (estimateTokens(text) <= budgetTokens) return text;
  return text.slice(-Math.max(1000, budgetTokens));
}

function buildTurns(job: DiscussionWorkerJob): ChatTurn[] {
  const turns: ChatTurn[] = [
    { role: 'system', content: job.instruction.filter(Boolean).join('\n') },
  ];

  for (const file of job.files) {
    turns.push({
      role: 'system',
      content: `【你的资料：${file.name}｜全文】\n${file.content}`,
    });
  }

  const history = truncateByBudget(
    job.history,
    Math.max(1000, Math.floor(job.settings.contextBudget * 0.6)),
  );
  if (history) turns.push({ role: 'system', content: `【此前讨论记录】\n${history}` });

  turns.push({ role: 'user', content: job.question });
  return turns;
}

function maybeRelease(slot: SlotState): void {
  if (!slot.leased || slot.released) return;
  if (slot.status === 'running') return;

  slot.released = true;
  send({
    type: 'leased_end',
    jobId: slot.jobId!,
    status: slot.status === 'error' ? 'error' : 'done',
    text: slot.resultText,
    error: slot.error,
    warning: slot.warning,
    toolEvents: drainToolEvents(slot),
  });

  slots.delete(slot.jobId!);
}

function normalizeToolName(value: unknown): string {
  return String(value ?? '')
    .replace(/^functions\./, '')
    .trim();
}

function summarizeArgs(args: Record<string, unknown>): string {
  const parts: string[] = [];

  for (const [key, value] of Object.entries(args)) {
    const text = JSON.stringify(value);
    parts.push(`${key}=${text.length > 80 ? text.slice(0, 80) + '…' : text}`);
  }

  return parts.join(', ');
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function webToolTimeoutMs(): number {
  const value = Number(process.env.DISCUSSION_WEB_TOOL_TIMEOUT_MS ?? 30000);
  if (!Number.isFinite(value)) return 30000;
  return Math.max(1000, Math.min(120000, Math.floor(value)));
}

function networkErrorMessage(prefix: string, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const timeout = webToolTimeoutMs();

  if (/abort|timeout/i.test(message)) {
    return `${prefix}超时：等待网络响应超过 ${timeout}ms。可增大 DISCUSSION_WEB_TOOL_TIMEOUT_MS，或稍后重试。`;
  }

  return `${prefix}失败：${message}`;
}

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

async function searchWithProvider(
  query: string,
  config: DiscussionSearchConfig,
  signal: AbortSignal,
): Promise<SearchResult[]> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(webToolTimeoutMs())]);
  const limit = Math.min(20, Math.max(1, config.maxResults || 5));

  if (config.provider === 'searxng') {
    const base = (config.endpoint || 'http://127.0.0.1:8081').replace(/\/$/, '');
    const url = `${base}/search?q=${encodeURIComponent(query)}&format=json&language=zh-CN`;
    const res = await fetch(url, {
      signal: timeout,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
    const data = (await res.json()) as { results?: Record<string, unknown>[] };

    return (data.results ?? []).slice(0, limit).map((item) => ({
      title: String(item.title ?? '无标题'),
      url: String(item.url ?? ''),
      snippet: String(item.content ?? item.snippet ?? ''),
    }));
  }

  if (config.provider === 'tavily') {
    const endpoint = config.endpoint || 'https://api.tavily.com/search';
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: timeout,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: config.apiKey,
        query,
        search_depth: 'basic',
        max_results: limit,
      }),
    });
    if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
    const data = (await res.json()) as { results?: Record<string, unknown>[] };

    return (data.results ?? []).slice(0, limit).map((item) => ({
      title: String(item.title ?? '无标题'),
      url: String(item.url ?? ''),
      snippet: String(item.content ?? item.snippet ?? ''),
    }));
  }

  if (config.provider === 'serper') {
    const endpoint = config.endpoint || 'https://google.serper.dev/search';
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: timeout,
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': config.apiKey ?? '',
      },
      body: JSON.stringify({ q: query, num: limit }),
    });
    if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);
    const data = (await res.json()) as { organic?: Record<string, unknown>[] };

    return (data.organic ?? []).slice(0, limit).map((item) => ({
      title: String(item.title ?? '无标题'),
      url: String(item.link ?? ''),
      snippet: String(item.snippet ?? ''),
    }));
  }

  if (config.provider === 'serpapi') {
    const endpoint = config.endpoint || 'https://serpapi.com/search';
    const url = new URL(endpoint);
    url.searchParams.set('engine', 'google');
    url.searchParams.set('q', query);
    url.searchParams.set('num', String(limit));
    if (config.apiKey) url.searchParams.set('api_key', config.apiKey);

    const res = await fetch(url.toString(), { signal: timeout });
    if (!res.ok) throw new Error(`SerpAPI HTTP ${res.status}`);
    const data = (await res.json()) as { organic_results?: Record<string, unknown>[] };

    return (data.organic_results ?? []).slice(0, limit).map((item) => ({
      title: String(item.title ?? '无标题'),
      url: String(item.link ?? ''),
      snippet: String(item.snippet ?? ''),
    }));
  }

  throw new Error(`未配置的搜索服务：${config.provider || 'none'}`);
}

function formatSearchResults(
  provider: string,
  query: string,
  results: SearchResult[],
): string {
  if (results.length === 0) {
    return `搜索服务 ${provider} 没有返回结果：${query}`;
  }

  return (
    `【联网搜索｜${provider}｜${query}】\n` +
    results
      .map(
        (item, index) =>
          `${index + 1}. ${item.title}\nURL: ${item.url}\n摘要：${item.snippet}`,
      )
      .join('\n\n')
  );
}

async function executeReadOnlyTool(
  name: string,
  args: Record<string, unknown>,
  job: DiscussionWorkerJob,
  signal: AbortSignal,
): Promise<{ content: string; summary: string; ok: boolean }> {
  if (name === 'list_worker_files') {
    const list = job.files.map((file) => `${file.name}（${file.content.length}字）`).join('\n') || '（没有资料文件）';
    return { content: list, summary: '列出私有资料', ok: true };
  }

  if (name === 'read_worker_file') {
    const wanted = String(args.name ?? args.file ?? '').toLowerCase();
    const start = Math.max(0, Number(args.start ?? 0) || 0);
    const length = Math.min(20000, Math.max(200, Number(args.length ?? 8000) || 8000));

    const file = job.files.find((item) =>
      item.name.toLowerCase().includes(wanted),
    );

    if (!file) return { content: `未找到资料：${wanted || '(空)'}`, summary: `读取 ${wanted}`, ok: false };

    return {
      content: file.content.slice(start, start + length),
      summary: `读取 ${file.name} ${start}–${start + length}`,
      ok: true,
    };
  }

  if (name === 'search_worker_files') {
    const query = String(args.query ?? '').trim();
    const limit = Math.min(20, Math.max(1, Number(args.limit ?? 5) || 5));
    const terms = query.split(/[\s，,。.!！？?]+/).filter(Boolean);

    if (!terms.length) {
      return { content: '查询为空', summary: '搜索私有资料', ok: false };
    }

    const results: string[] = [];

    for (const file of job.files) {
      for (const term of terms) {
        const lower = file.content.toLowerCase();
        const needle = term.toLowerCase();
        let from = 0;
        let count = 0;

        while (count < limit) {
          const index = lower.indexOf(needle, from);
          if (index < 0) break;
          const start = Math.max(0, index - 120);
          const end = Math.min(file.content.length, index + needle.length + 240);
          results.push(
            `【${file.name}｜${start}】\n${file.content.slice(start, end)}`,
          );
          from = index + needle.length;
          count += 1;
        }
      }
    }

    return {
      content: results.slice(0, limit).join('\n\n') || '没有命中',
      summary: `搜索私有资料 ${query}`,
      ok: true,
    };
  }

  if (name === 'web_fetch') {
    const url = String(args.url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) {
      return { content: 'URL 必须以 http(s) 开头', summary: '抓取网页', ok: false };
    }

    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(webToolTimeoutMs())]),
        headers: {
          'User-Agent': 'Mozilla/5.0 ChapterMemResearch',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const text = htmlToText(await res.text()).slice(0, 20000);
      return { content: text, summary: `抓取网页 ${url.slice(0, 120)}`, ok: true };
    } catch (err) {
      return {
        content: networkErrorMessage('抓取网页', err),
        summary: `抓取网页 ${url.slice(0, 120)}`,
        ok: false,
      };
    }
  }

  if (name === 'web_search') {
    const query = String(args.query ?? '').trim();
    if (!query) return { content: '查询为空', summary: '联网搜索', ok: false };

    if (!job.search.enabled || job.search.provider === 'none') {
      return {
        content: '该智能体没有启用联网搜索；请在智能体配置里开启并选择搜索服务。',
        summary: `联网搜索 ${query}`,
        ok: false,
      };
    }

    try {
      const results = await searchWithProvider(query, job.search, signal);
      return {
        content: formatSearchResults(job.search.provider, query, results).slice(0, 20000),
        summary: `联网搜索 ${query}｜${job.search.provider}`,
        ok: true,
      };
    } catch (err) {
      return {
        content: networkErrorMessage('联网搜索', err),
        summary: `联网搜索 ${query}｜${job.search.provider}`,
        ok: false,
      };
    }
  }

  return {
    content: `未知或不允许的只读工具：${name}`,
    summary: `未知工具 ${name}`,
    ok: false,
  };
}

function workerTools(job: DiscussionWorkerJob): ChatToolDefinition[] {
  const tools: ChatToolDefinition[] = [
    {
      type: 'function',
      function: {
        name: 'list_worker_files',
        description: '列出当前智能体自己的资料文件。',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_worker_file',
        description: '读取当前智能体私有资料的一个片段。',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '文件名或文件名片段' },
            start: { type: 'integer', description: '起始字符位置' },
            length: { type: 'integer', description: '读取字符数' },
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_worker_files',
        description: '在当前智能体私有资料中搜索关键词。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '搜索关键词' },
            limit: { type: 'integer', description: '最多返回几条' },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'web_fetch',
        description: '读取一个网页 URL 的正文，用于查看搜索结果的具体内容。',
        parameters: {
          type: 'object',
          properties: { url: { type: 'string', description: 'http(s) 网页地址' } },
          required: ['url'],
          additionalProperties: false,
        },
      },
    },
  ];

  if (job.search.enabled && job.search.provider !== 'none') {
    tools.push({
      type: 'function',
      function: {
        name: 'web_search',
        description:
          '联网搜索。用于第一轮查资料或后续换关键词补充搜索。返回标题、URL 和摘要；必要时可继续调用 web_fetch 读取 URL，或再次调用 web_search 换关键词验证。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '搜索关键词' },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
    });
  }

  return tools;
}

function parseToolArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function run(job: DiscussionWorkerJob, slot: SlotState): Promise<void> {
  const controller = new AbortController();
  controllers.set(job.jobId, controller);
  const turns = buildTurns(job);
  const tools = workerTools(job);

  const toolInstruction = [
    '## Execution Bias',
    '- 只做用户要求的一件事；在当前任务范围内复用已有授权。遵守用户指令、技能门槛、安全规则和工具策略。',
    '- 工具可访问不等于用户授权。读取和核查保持只读；不要做未要求的外部、破坏性、不可逆或隐私敏感动作。',
    '- 常规且可逆的细节自行决定；有重大未定选择时询问用户，同时继续做不依赖该选择的部分。',
    '- 对弱查询、空结果或不可信结果，必须换不同查询词或不同来源重试。可变事实必须实时核查。',
    '- 最终判断必须基于证据。长任务中先给简短进度，然后继续执行。',
    '- 工具通过标准 tool_calls 发起，结果会以 tool 消息返回。需要外部资料时调用 web_search；需要看某个结果详情时调用 web_fetch。',
    '- 不要尝试写文件、删除、数据库修改等写操作；这些工具没有开放。',
  ].join('\n');

  turns.splice(1, 0, { role: 'system', content: toolInstruction });

  try {
    const maxSteps = 8;
    let finalText = '';

    for (let step = 0; step < maxSteps; step += 1) {
      if (slot.status !== 'running') return;

      let stepText = '';

      const result = await streamChat({
        settings: job.settings,
        messages: turns,
        signal: controller.signal,
        disableThinking: job.disableThinking,
        tools,
        toolChoice: 'auto',
        onReasoning: (piece) => handleReasoning(slot, piece, controller),
        onDelta: (piece) => {
          stepText += piece;
          if (slot.leased) {
            send({ type: 'leased_delta', jobId: job.jobId, text: piece });
          } else {
            slot.buffer.push(piece);
          }
        },
      });

      const toolCalls: ChatToolCall[] = (result.toolCalls ?? []).filter(
        (call) => call?.function?.name,
      );

      if (toolCalls.length === 0) {
        finalText = (result.text || stepText).trim();
        slot.resultText = finalText;
        slot.status = 'done';
        maybeRelease(slot);
        return;
      }

      turns.push({
        role: 'assistant',
        content: result.text || stepText || '',
        tool_calls: toolCalls,
      });

      for (const call of toolCalls) {
        const toolName = normalizeToolName(call.function.name);
        const toolArgs = parseToolArguments(call.function.arguments);
        const started = Date.now();

        const toolResult = await executeReadOnlyTool(
          toolName,
          toolArgs,
          job,
          controller.signal,
        );

        slot.toolEvents.push({
          name: toolName,
          summary: `${summarizeArgs(toolArgs)}`,
          result: toolResult.content.slice(0, 160),
          ok: toolResult.ok,
          durationMs: Date.now() - started,
          toolCallId: call.id,
        });

        turns.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify({
            ok: toolResult.ok,
            name: toolName,
            summary: toolResult.summary,
            content: toolResult.content,
          }),
        });
      }
    }

    slot.resultText = finalText || '工具步骤达到上限，请基于现有信息继续。';
    slot.status = 'done';
    maybeRelease(slot);
  } catch (err) {
    if (slot.status === 'done' || slot.status === 'error') return;
    slot.error = err instanceof Error ? err.message : String(err);
    slot.status = 'error';
    maybeRelease(slot);
  } finally {
    controllers.delete(job.jobId);
  }
}

const SENTENCE_SEPARATOR = /[，,。.\n\r]+/u;

function normalizeSentence(text: string): string {
  return text
    .trim()
    .replace(/^[-*•\d.、]+/u, '')
    .replace(/[\p{P}\p{S}]/gu, '')
    .replace(/\s+/gu, '')
    .toLocaleLowerCase();
}

function detectSymbolLoop(tail: string): string | null {
  const compact = tail.replace(/\s+/gu, '');
  if (!compact || compact.length < 12) return null;
  if (/[\p{L}\p{N}]/u.test(compact)) return null;

  for (let length = 1; length <= 6; length += 1) {
    if (compact.length < length * 5) continue;

    const pattern = compact.slice(0, length);
    let repeated = true;
    for (let i = length; i < compact.length; i += length) {
      if (compact.slice(i, i + length) !== pattern) {
        repeated = false;
        break;
      }
    }
    if (repeated) return '思考中出现无意义符号循环';
  }

  if (compact.length >= 30) return '思考中出现无意义符号刷屏';
  return null;
}

function detectRepeatedSentence(tail: string): string | null {
  const counts = new Map<string, number>();

  for (const raw of tail.split(SENTENCE_SEPARATOR)) {
    const sentence = normalizeSentence(raw);
    if (sentence.length < 4) continue;
    counts.set(sentence, (counts.get(sentence) ?? 0) + 1);
  }

  for (const count of counts.values()) {
    if (count > 4) return '思考中同一短句重复超过4次';
  }

  return null;
}

function detectReasoningLoop(tail: string): string | null {
  return detectSymbolLoop(tail) ?? detectRepeatedSentence(tail);
}

function handleReasoning(slot: SlotState, piece: string, controller: AbortController): void {
  if (slot.status !== 'running' || slot.loopDetected) return;

  slot.reasoningTail = (slot.reasoningTail + piece).slice(-6000);
  const reason = detectReasoningLoop(slot.reasoningTail);
  if (!reason) return;

  slot.loopDetected = true;
  slot.error = `检测到思考异常：${reason}，已停止该成员的模型请求；本轮其他成员继续`;
  slot.status = 'error';
  controller.abort();
  maybeRelease(slot);
}

function drainToolEvents(slot: SlotState): ToolEvent[] {
  const events = slot.toolEvents;
  slot.toolEvents = [];
  return events;
}

function handlePoll(jobId: string, cursor: number): void {
  const slot = slots.get(jobId);
  if (!slot) {
    send({
      type: 'poll_result',
      jobId,
      cursor,
      chunks: [],
      status: 'idle',
      text: '',
      error: '任务不存在',
      warning: null,
      toolEvents: [],
    });
    return;
  }

  const warning = slot.warning;
  slot.warning = null;

  send({
    type: 'poll_result',
    jobId,
    cursor,
    chunks: slot.buffer.slice(cursor),
    status: slot.status,
    text: slot.resultText,
    error: slot.error,
    warning,
    toolEvents: drainToolEvents(slot),
  });
}

function handleGrant(jobId: string, cursor: number): void {
  const slot = slots.get(jobId);
  if (!slot) {
    send({
      type: 'leased_end',
      jobId,
      status: 'error',
      text: '',
      error: '任务不存在',
      warning: null,
      toolEvents: [],
    });
    return;
  }

  slot.leased = true;

  for (const chunk of slot.buffer.slice(cursor)) {
    send({ type: 'leased_delta', jobId, text: chunk });
  }
  slot.buffer = [];

  maybeRelease(slot);
}

function handleAbort(jobId: string): void {
  const controller = controllers.get(jobId);
  if (controller) controller.abort();

  const slot = slots.get(jobId);
  if (slot && slot.status === 'running') {
    slot.error = '已中止';
    slot.status = 'error';
    maybeRelease(slot);
  }
}

process.on('disconnect', () => {
  for (const controller of controllers.values()) controller.abort();
  process.exit(0);
});

process.on('message', (message: unknown) => {
  const input = message as WorkerIncoming;
  if (!input || typeof input.type !== 'string') return;

  if (input.type === 'run' && input.job) {
    const slot: SlotState = {
      jobId: input.job.jobId,
      status: 'running',
      buffer: [],
      pending: [],
      resultText: '',
      error: null,
      leased: false,
      released: false,
      reasoningTail: '',
      loopDetected: false,
      warning: null,
      toolEvents: [],
    };
    slots.set(input.job.jobId, slot);
    void run(input.job, slot);
    send({ type: 'run_ack', jobId: input.job.jobId });
    return;
  }

  if (input.type === 'poll' && input.jobId) {
    handlePoll(input.jobId, Number(input.cursor) || 0);
    return;
  }

  if (input.type === 'grant' && input.jobId) {
    handleGrant(input.jobId, Number(input.cursor) || 0);
    return;
  }

  if (input.type === 'abort' && input.jobId) {
    handleAbort(input.jobId);
  }
});
