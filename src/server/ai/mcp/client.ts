import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { McpServerConfig } from './config.ts';

interface McpConnection {
  client: Client;
  config: McpServerConfig;
}

const connections = new Map<string, Promise<McpConnection>>();

async function connect(config: McpServerConfig): Promise<McpConnection> {
  const client = new Client(
    { name: 'chaptermem', version: '0.1.0' },
    { capabilities: {} },
  );

  if (config.transport === 'stdio') {
    if (!config.command) throw new Error(`MCP ${config.id} 缺少 command`);
    await client.connect(
      new StdioClientTransport({
        command: config.command,
        args: config.args ?? [],
        env: config.env,
      }),
    );
  } else {
    if (!config.url) throw new Error(`MCP ${config.id} 缺少 url`);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(config.url), {
        requestInit: config.headers ? { headers: config.headers } : undefined,
      }),
    );
  }

  return { client, config };
}

export async function closeMcpConnections(): Promise<void> {
  const entries = [...connections.entries()];
  connections.clear();

  await Promise.all(
    entries.map(async ([, pending]) => {
      try {
        const connection = await pending;
        await connection.client.close();
      } catch {
        // 连接失败时无需额外处理
      }
    }),
  );
}

export function getMcpConnection(config: McpServerConfig): Promise<McpConnection> {
  const key = JSON.stringify(config);
  let existing = connections.get(key);
  if (!existing) {
    existing = connect(config);
    connections.set(key, existing);
    existing.catch(() => connections.delete(key));
  }
  return existing;
}

export async function listMcpTools(config: McpServerConfig): Promise<
  {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
  }[]
> {
  const { client } = await getMcpConnection(config);
  const result = await client.listTools(undefined, {
    timeout: config.timeoutMs ?? 30000,
  });
  return result.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema as Record<string, unknown> | undefined,
  }));
}

export interface McpCallResult {
  content: string;
  structuredContent?: Record<string, unknown>;
  isError: boolean;
}

export async function callMcpTool(
  config: McpServerConfig,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<McpCallResult> {
  const { client } = await getMcpConnection(config);
  const timeoutSignal = AbortSignal.timeout(config.timeoutMs ?? 30000);
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  const result = await client.callTool(
    { name, arguments: args },
    undefined,
    { signal: combinedSignal },
  );

  const parts = Array.isArray(result.content)
    ? result.content
        .map((item) => {
          if (item.type === 'text' && typeof item.text === 'string') return item.text;
          if (item.type === 'resource' && item.resource) {
            return JSON.stringify(item.resource);
          }
          return '';
        })
        .filter(Boolean)
    : [];

  return {
    content: parts.join('\n\n'),
    structuredContent:
      result.structuredContent && typeof result.structuredContent === 'object'
        ? (result.structuredContent as Record<string, unknown>)
        : undefined,
    isError: result.isError === true,
  };
}
