import { streamChat, type ChatTurn } from './ai/client.ts';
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

async function run(job: DiscussionWorkerJob, slot: SlotState): Promise<void> {
  const controller = new AbortController();
  controllers.set(job.jobId, controller);
  const turns = buildTurns(job);

  const webTools = job.search.enabled && job.search.provider !== 'none'
    ? '、web_search、web_fetch'
    : '、web_fetch';

  const toolInstruction = [
    '你可以使用只读工具查资料，所有工具结果只进入你自己的上下文。',
    `可用工具：list_worker_files、read_worker_file、search_worker_files${webTools}。`,
    '需要工具时，只输出一行：[[TOOL]]{"name":"工具名","args":{}}[[/TOOL]]',
    '联网搜索必须分两轮：web_search 只算第一轮初查；之后必须换一个不同关键词再次调用 web_search。',
    'web_fetch 只算读取细节，不算完成第二轮搜索。未完成第二轮搜索时，不能直接给最终答案；即使得到了看似可用的结果，也必须再搜一次。',
    '不要调用写文件、删除、数据库修改等工具；这些工具未开放。',
  ].join('\n');

  turns.splice(1, 0, { role: 'system', content: toolInstruction });

  try {
    const maxSteps = 6;
    let finalText = '';
    let searchUsed = false;
    let searchVerified = false;
    let lastSearchQuery = '';

    for (let step = 0; step < maxSteps; step += 1) {
      if (slot.status !== 'running') return;

      let fullText = '';
      let visibleText = '';
      let lineBuffer = '';

      const awaitingSearchVerification = searchUsed && !searchVerified;

      const flushLine = (line: string) => {
        const clean = line.trimEnd();
        if (!clean) return;
        if (clean.includes('[[TOOL]]') || clean.includes('[[/TOOL]]')) return;

        // 搜索后验证完成前，模型若直接写答案，先暂存，不显示给用户。
        if (!awaitingSearchVerification) {
          if (slot.leased) {
            send({ type: 'leased_delta', jobId: job.jobId, text: clean + '\n' });
          } else {
            slot.buffer.push(clean + '\n');
          }
        }
        visibleText += clean + '\n';
      };

      const result = await streamChat({
        settings: job.settings,
        messages: turns,
        signal: controller.signal,
        disableThinking: job.disableThinking,
        onReasoning: (piece) => handleReasoning(slot, piece, controller),
        onDelta: (piece) => {
          fullText += piece;
          lineBuffer += piece;

          while (lineBuffer.includes('\n')) {
            const index = lineBuffer.indexOf('\n');
            const line = lineBuffer.slice(0, index);
            lineBuffer = lineBuffer.slice(index + 1);
            flushLine(line);
          }

          if (lineBuffer.includes('[[TOOL]]')) return;
        },
      });

      if (!fullText && result.text) fullText = result.text;
      if (lineBuffer && !lineBuffer.includes('[[TOOL]]')) flushLine(lineBuffer);
      finalText = (visibleText || fullText).trim();

      const toolMatch = fullText.match(/\[\[TOOL\]\]([\s\S]*?)\[\[\/TOOL\]\]/);

      if (!toolMatch) {
        if (awaitingSearchVerification) {
          turns.push({
            role: 'system',
            content:
              '你刚才没有调用第二轮搜索，答案暂不采纳。' +
              '现在必须换一个不同关键词调用 web_search；web_fetch 不算第二轮搜索。' +
              '如果无法继续验证，就明确回答“信息不足”。',
          });
          continue;
        }

        slot.resultText = (visibleText || fullText).trim();
        slot.status = 'done';
        maybeRelease(slot);
        return;
      }

      let toolName = '';
      let toolArgs: Record<string, unknown> = {};

      try {
        const parsed = JSON.parse(toolMatch[1].trim());
        toolName = normalizeToolName(parsed.name ?? parsed.tool);
        toolArgs =
          parsed.args && typeof parsed.args === 'object'
            ? (parsed.args as Record<string, unknown>)
            : {};
      } catch {
        toolName = '';
      }

      if (awaitingSearchVerification && toolName === 'web_search') {
        const newQuery = String(toolArgs.query ?? '').trim();
        if (newQuery && newQuery === lastSearchQuery) {
          turns.push({
            role: 'system',
            content:
              '第二轮搜索必须使用不同关键词，不能重复上一轮查询。' +
              '请换一个角度或具体细节重新调用 web_search。',
          });
          continue;
        }
      }

      const started = Date.now();
      const toolResult = toolName
        ? await executeReadOnlyTool(toolName, toolArgs, job, controller.signal)
        : { content: '工具调用格式无法解析', summary: '无法解析工具调用', ok: false };

      if (toolName === 'web_search' && toolResult.ok) {
        if (awaitingSearchVerification) {
          searchVerified = true;
        } else {
          searchUsed = true;
          lastSearchQuery = String(toolArgs.query ?? '').trim();
        }
      }


      const event: ToolEvent = {
        name: toolName || 'unknown',
        summary: `${summarizeArgs(toolArgs)}`,
        result: toolResult.content.slice(0, 160),
        ok: toolResult.ok,
        durationMs: Date.now() - started,
      };
      slot.toolEvents.push(event);

      let followUp = '请基于工具结果继续：如果信息不足，可以再调用一个只读工具；如果足够，给出最终回答。';

      if (toolName === 'web_search' && toolResult.ok) {
        followUp = searchVerified
          ? '第二轮搜索已完成。现在可以读取细节或给出最终回答。'
          : '这只是第一轮搜索。接下来必须换一个不同关键词调用 web_search；不能现在给最终答案。';
      }

      turns.push({
        role: 'system',
        content:
          `【工具结果：${event.name}｜${event.summary}】\n` +
          `${toolResult.content}\n\n` +
          followUp,
      });
    }

    if (searchUsed && !searchVerified) {
      slot.resultText = '信息不足：只完成第一轮搜索，未完成第二轮搜索。';
    } else {
      slot.resultText = finalText || '工具步骤达到上限，请基于现有信息继续。';
    }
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
