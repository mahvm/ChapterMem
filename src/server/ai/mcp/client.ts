import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  PromptListChangedNotificationSchema,
  ResourceListChangedNotificationSchema,
  ToolListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { McpServerConfig } from './config.ts';
import { projectMcpContent } from './content.ts';

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface McpResourceInfo {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptInfo {
  name: string;
  description?: string;
  arguments?: unknown[];
}

export interface McpCatalog {
  tools: McpToolInfo[];
  resources: McpResourceInfo[];
  prompts: McpPromptInfo[];
  fetchedAt: number;
  stale: boolean;
}

interface McpConnection {
  client: Client;
  config: McpServerConfig;
  failures: number;
  retired: boolean;
  lastError: string | null;
}

interface CatalogState {
  catalog: McpCatalog;
  configKey: string;
}

const MAX_LIST_PAGES = 128;
const MAX_LIST_ITEMS = 16384;
const MAX_LIST_BYTES = 10 * 1024 * 1024;

const connections = new Map<string, Promise<McpConnection>>();
const catalogs = new Map<string, CatalogState>();
const retiredConnections = new Set<Promise<McpConnection>>();

function configKey(config: McpServerConfig): string {
  return JSON.stringify(config);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function makeClient(): Client {
  return new Client(
    { name: 'chaptermem', version: '0.1.0' },
    { capabilities: {} },
  );
}

async function invalidateCatalog(config: McpServerConfig): Promise<void> {
  catalogs.delete(configKey(config));
}

async function retireConnection(config: McpServerConfig, pending: Promise<McpConnection>, reason: string): Promise<void> {
  retiredConnections.add(pending);
  connections.delete(configKey(config));
  await invalidateCatalog(config);
  try {
    const connection = await pending;
    connection.retired = true;
    connection.lastError = reason;
    await connection.client.close();
  } catch {
    // 已失败的连接无需重复处理
  }
}

async function connect(config: McpServerConfig): Promise<McpConnection> {
  const client = makeClient();
  const timeoutSignal = AbortSignal.timeout(config.connectionTimeoutMs);

  if (config.transport === 'stdio') {
    if (!config.command) throw new Error(`MCP ${config.id} 缺少 command`);
    await client.connect(
      new StdioClientTransport({
        command: config.command,
        args: config.args ?? [],
        env: config.env,
      }),
      { signal: timeoutSignal },
    );
  } else if (!config.url) {
    throw new Error(`MCP ${config.id} 缺少 url`);
  } else if (config.transport === 'sse') {
    await client.connect(
      new SSEClientTransport(new URL(config.url), { requestInit: config.headers ? { headers: config.headers } : undefined }),
      { signal: timeoutSignal },
    );
  } else {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(config.url), {
        requestInit: config.headers ? { headers: config.headers } : undefined,
      }),
      { signal: timeoutSignal },
    );
  }

  const connection: McpConnection = {
    client,
    config,
    failures: 0,
    retired: false,
    lastError: null,
  };

  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    void invalidateCatalog(config);
  });
  client.setNotificationHandler(ResourceListChangedNotificationSchema, () => {
    void invalidateCatalog(config);
  });
  client.setNotificationHandler(PromptListChangedNotificationSchema, () => {
    void invalidateCatalog(config);
  });

  return connection;
}

export function getMcpConnection(config: McpServerConfig): Promise<McpConnection> {
  const key = configKey(config);
  let existing = connections.get(key);
  if (!existing || retiredConnections.has(existing)) {
    existing = connect(config);
    connections.set(key, existing);
    existing.catch((error) => {
      connections.delete(key);
      console.error(`[mcp] 连接失败 ${config.id}: ${errorMessage(error)}`);
    });
  }
  return existing;
}

export async function closeMcpConnections(): Promise<void> {
  const pending = [...connections.values()];
  connections.clear();
  catalogs.clear();

  await Promise.all(
    pending.map(async (item) => {
      try {
        const connection = await item;
        await connection.client.close();
      } catch {
        // 忽略关闭失败
      }
    }),
  );
}

async function collectPaginated<T>(
  label: string,
  load: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string }>,
): Promise<T[]> {
  const items: T[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let bytes = 0;

  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const result = await load(cursor);
    items.push(...result.items);
    bytes += JSON.stringify(result.items).length;
    if (items.length > MAX_LIST_ITEMS || bytes > MAX_LIST_BYTES) {
      throw new Error(`${label} 数量或体积超过上限`);
    }
    const next = result.nextCursor;
    if (!next || cursors.has(next)) break;
    cursors.add(next);
    cursor = next;
  }

  return items;
}

async function buildCatalog(config: McpServerConfig): Promise<McpCatalog> {
  const { client } = await getMcpConnection(config);
  const timeout = config.requestTimeoutMs;

  const [tools, resources, prompts] = await Promise.all([
    collectPaginated<McpToolInfo>('tools/list', async (cursor) => {
      const result = await client.listTools(cursor ? { cursor } : undefined, { timeout });
      return {
        items: result.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema as Record<string, unknown> | undefined,
          outputSchema: (tool as { outputSchema?: Record<string, unknown> }).outputSchema,
        })),
        nextCursor: (result as { nextCursor?: string }).nextCursor,
      };
    }),
    collectPaginated<McpResourceInfo>('resources/list', async (cursor) => {
      const result = await client.listResources(cursor ? { cursor } : undefined, { timeout });
      return {
        items: result.resources.map((resource) => ({
          uri: String(resource.uri),
          name: resource.name,
          description: resource.description,
          mimeType: resource.mimeType,
        })),
        nextCursor: (result as { nextCursor?: string }).nextCursor,
      };
    }).catch(() => []),
    collectPaginated<McpPromptInfo>('prompts/list', async (cursor) => {
      const result = await client.listPrompts(cursor ? { cursor } : undefined, { timeout });
      return {
        items: result.prompts.map((prompt) => ({
          name: prompt.name,
          description: prompt.description,
          arguments: prompt.arguments as unknown[] | undefined,
        })),
        nextCursor: (result as { nextCursor?: string }).nextCursor,
      };
    }).catch(() => []),
  ]);

  return { tools, resources, prompts, fetchedAt: Date.now(), stale: false };
}

export async function getMcpCatalog(
  config: McpServerConfig,
  force = false,
): Promise<McpCatalog> {
  const key = configKey(config);
  const cached = catalogs.get(key);
  const fresh = cached && Date.now() - cached.catalog.fetchedAt < config.catalogTtlMs;

  if (cached && fresh && !force) return cached.catalog;
  if (cached && !force) {
    try {
      const catalog = await buildCatalog(config);
      catalogs.set(key, { catalog, configKey: key });
      return catalog;
    } catch (error) {
      console.error(`[mcp] catalog 刷新失败，使用缓存 ${config.id}: ${errorMessage(error)}`);
      return { ...cached.catalog, stale: true };
    }
  }

  try {
    const catalog = await buildCatalog(config);
    catalogs.set(key, { catalog, configKey: key });
    return catalog;
  } catch (error) {
    if (cached) return { ...cached.catalog, stale: true };
    throw error;
  }
}

export interface McpCallResult {
  content: string;
  structuredContent?: Record<string, unknown>;
  details: Record<string, unknown>;
  isError: boolean;
}

async function callWithRecovery<T>(
  config: McpServerConfig,
  pending: Promise<McpConnection>,
  action: (connection: McpConnection) => Promise<T>,
): Promise<T> {
  try {
    const connection = await pending;
    const result = await action(connection);
    connection.failures = 0;
    connection.lastError = null;
    return result;
  } catch (error) {
    const connection = await pending.catch(() => undefined);
    if (connection) {
      connection.failures += 1;
      connection.lastError = errorMessage(error);
      if (connection.failures >= 3) {
        void retireConnection(config, pending, connection.lastError);
      }
    }
    throw error;
  }
}

export async function callMcpTool(
  config: McpServerConfig,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<McpCallResult> {
  const pending = getMcpConnection(config);
  const timeoutSignal = AbortSignal.timeout(config.requestTimeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  return callWithRecovery(config, pending, async ({ client }) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { signal: combinedSignal });
    const projected = projectMcpContent(result);
    return {
      content: projected.content,
      structuredContent: projected.hasStructuredContent
        ? (projected.details.structuredContent as Record<string, unknown>)
        : undefined,
      details: projected.details,
      isError: projected.isError,
    };
  });
}

export async function callMcpReadResource(
  config: McpServerConfig,
  uri: string,
  signal?: AbortSignal,
): Promise<McpCallResult> {
  const pending = getMcpConnection(config);
  const combinedSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(config.requestTimeoutMs)])
    : AbortSignal.timeout(config.requestTimeoutMs);

  return callWithRecovery(config, pending, async ({ client }) => {
    const result = await client.readResource({ uri }, { signal: combinedSignal });
    const contents = Array.isArray(result.contents) ? result.contents : [];
    const parts = contents.map((item) => {
      const row = item as Record<string, unknown>;
      return typeof row.text === 'string' ? row.text : `[资源] ${String(row.uri ?? uri)}`;
    });
    return {
      content: parts.join('\n\n'),
      details: { uri, contents },
      isError: false,
    };
  });
}

export async function callMcpGetPrompt(
  config: McpServerConfig,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<McpCallResult> {
  const pending = getMcpConnection(config);
  const combinedSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(config.requestTimeoutMs)])
    : AbortSignal.timeout(config.requestTimeoutMs);

  return callWithRecovery(config, pending, async ({ client }) => {
    const result = await client.getPrompt(
      { name, arguments: Object.fromEntries(Object.entries(args).map(([key, value]) => [key, String(value)])) },
      { signal: combinedSignal },
    );
    const messages = Array.isArray(result.messages) ? result.messages : [];
    const content = messages
      .map((message) => {
        const row = message as { content?: unknown };
        return typeof row.content === 'string' ? row.content : JSON.stringify(row.content);
      })
      .join('\n\n');
    return { content, details: { prompt: name, messages }, isError: false };
  });
}
