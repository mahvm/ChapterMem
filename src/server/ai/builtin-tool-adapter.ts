import type { DiscussionWorkerJob } from '../discussion-worker.ts';
import type { DiscussionToolPolicy } from '../discussions-shared.ts';
import type {
  AgentTool,
  JsonObject,
  ToolExecutionResult,
} from './tool-runtime.ts';

export interface BuiltinToolAdapterDeps {
  job: DiscussionWorkerJob;
  policy: DiscussionToolPolicy;
  executeReadOnlyTool: (
    name: string,
    args: Record<string, unknown>,
    job: DiscussionWorkerJob,
    signal: AbortSignal,
    policy: DiscussionToolPolicy,
  ) => Promise<ToolExecutionResult>;
}

function jsonSchema(
  type: 'object',
  properties: JsonObject,
  required: string[] = [],
): JsonObject {
  return { type, properties, required, additionalProperties: false };
}

function normalizeString(args: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = typeof args[key] === 'string' ? args[key].trim() : args[key];
  return value === undefined ? args : { ...args, [key]: value };
}

function normalizeInteger(
  args: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): Record<string, unknown> {
  const value = Number(args[key] ?? fallback);
  const normalized = Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.floor(value)))
    : fallback;
  return { ...args, [key]: normalized };
}

export function buildBuiltinAgentTools({
  job,
  policy,
  executeReadOnlyTool,
}: BuiltinToolAdapterDeps): AgentTool[] {
  const run = (name: string, args: Record<string, unknown>, signal: AbortSignal) =>
    executeReadOnlyTool(name, args, job, signal, policy);

  const tools: AgentTool[] = [
    {
      name: 'list_worker_files',
      source: 'builtin',
      owner: 'core',
      toolId: 'builtin:core:list_worker_files',
      capability: 'read',
      label: '列出私有资料',
      description: '列出当前智能体自己的资料文件。',
      parameters: jsonSchema('object', {}),
      execute: async ({ signal }) => run('list_worker_files', {}, signal),
    },
    {
      name: 'read_worker_file',
      source: 'builtin',
      owner: 'core',
      toolId: 'builtin:core:read_worker_file',
      capability: 'read',
      label: '读取私有资料',
      description: '读取当前智能体私有资料的一个片段。',
      parameters: jsonSchema('object', {
        fileId: { type: 'string', minLength: 1, description: '资料编号' },
        chunkId: { type: 'string', minLength: 1, description: '分段编号' },
        name: { type: 'string', minLength: 1, description: '文件名或文件名片段' },
        start: { type: 'integer', minimum: 0, maximum: 1000000 },
        length: { type: 'integer', minimum: 200, maximum: 20000 },
      }),
      prepareArguments: (args) => {
        let prepared = args;
        for (const key of ['fileId', 'chunkId', 'name']) {
          if (key in prepared) prepared = normalizeString(prepared, key);
        }
        return normalizeInteger(
          normalizeInteger(prepared, 'start', 0, 0, 1000000),
          'length',
          8000,
          200,
          20000,
        );
      },
      execute: async ({ args, signal }) => run('read_worker_file', args, signal),
    },
    {
      name: 'search_worker_files',
      source: 'builtin',
      owner: 'core',
      toolId: 'builtin:core:search_worker_files',
      capability: 'read',
      label: '搜索私有资料',
      description: '在当前智能体私有资料中搜索关键词。',
      parameters: jsonSchema(
        'object',
        {
          query: { type: 'string', minLength: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        ['query'],
      ),
      prepareArguments: (args) =>
        normalizeInteger(normalizeString(args, 'query'), 'limit', 5, 1, 20),
      execute: async ({ args, signal }) => run('search_worker_files', args, signal),
    },
    {
      name: 'search_discussion_history',
      source: 'builtin',
      owner: 'core',
      toolId: 'builtin:core:search_discussion_history',
      capability: 'read',
      label: '搜索对话历史',
      description:
        '在当前讨论的完整历史中搜索关键词。当前上下文只显示最近一段历史；用这个工具可以找回被截断的早先对话。',
      parameters: jsonSchema(
        'object',
        {
          query: { type: 'string', minLength: 1, description: '要查找的关键词，可用空格分隔多个词' },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        ['query'],
      ),
      prepareArguments: (args) =>
        normalizeInteger(normalizeString(args, 'query'), 'limit', 8, 1, 20),
      execute: async ({ args, signal }) => run('search_discussion_history', args, signal),
    },
    {
      name: 'web_fetch',
      source: 'builtin',
      owner: 'core',
      toolId: 'builtin:core:web_fetch',
      capability: 'network-read',
      label: '抓取网页',
      description: '读取一个网页 URL 的正文，用于查看搜索结果的具体内容。',
      parameters: jsonSchema('object', { url: { type: 'string', minLength: 1 } }, ['url']),
      prepareArguments: (args) => normalizeString(args, 'url'),
      execute: async ({ args, signal }) => run('web_fetch', args, signal),
    },
  ];

  if (job.search.enabled && job.search.provider !== 'none') {
    tools.push({
      name: 'web_search',
      source: 'builtin',
      owner: 'core',
      toolId: 'builtin:core:web_search',
      capability: 'network-read',
      label: '联网搜索',
      description:
        '联网搜索。返回标题、URL 和摘要；必要时可继续调用 web_fetch 读取 URL，或再次调用 web_search 换关键词验证。',
      parameters: jsonSchema('object', { query: { type: 'string', minLength: 1 } }, ['query']),
      prepareArguments: (args) => normalizeString(args, 'query'),
      execute: async ({ args, signal }) => run('web_search', args, signal),
    });
  }

  return tools;
}
