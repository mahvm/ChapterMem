import type {
  AgentTool,
  JsonObject,
  ToolExecutionResult,
  ToolSource,
} from '../tool-runtime.ts';
import { callMcpTool, listMcpTools } from './client.ts';
import { loadMcpServerConfigs, type McpServerConfig } from './config.ts';

function normalizeSchema(value: unknown): JsonObject {
  if (!value || typeof value !== 'object') {
    return { type: 'object', properties: {}, required: [], additionalProperties: false };
  }
  return value as JsonObject;
}

function mcpResultToText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (result === undefined || result === null) return '';
  return JSON.stringify(result, null, 2);
}

export async function listMcpAgentTools(): Promise<AgentTool[]> {
  const configs = loadMcpServerConfigs();
  const tools: AgentTool[] = [];

  for (const config of configs) {
    try {
      const remoteTools = await listMcpTools(config);
      for (const remote of remoteTools) {
        if (config.allowlist && !config.allowlist.includes(remote.name)) continue;

        const name = `${config.prefix ?? ''}${remote.name}`;
        const source: ToolSource = 'mcp';

        tools.push({
          name,
          label: `${config.name ?? config.id} · ${remote.name}`,
          description: remote.description || `MCP 工具：${remote.name}`,
          parameters: normalizeSchema(remote.inputSchema),
          source,
          executionMode: 'parallel',
          execute: async ({ args, signal, toolCallId }): Promise<ToolExecutionResult> => {
            const result = await callMcpTool(config, remote.name, args, signal);
            const details = {
              serverId: config.id,
              serverName: config.name ?? config.id,
              remoteName: remote.name,
              toolCallId,
              structuredContent: result.structuredContent ?? null,
            };
            const content = result.structuredContent
              ? `${result.content}\n\n${mcpResultToText(result.structuredContent)}`.trim()
              : result.content;

            return {
              content: content || (result.isError ? 'MCP 工具返回错误，但没有错误文本。' : ''),
              summary: result.isError ? `MCP 错误 ${remote.name}` : `MCP ${remote.name}`,
              ok: !result.isError,
              status: result.isError ? 'error' : content ? 'ok' : 'empty',
              details,
            };
          },
        });
      }
    } catch (error) {
      console.error(
        `[mcp] 加载工具失败 server=${config.id}`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return tools;
}

export function hasMcpServers(): boolean {
  return loadMcpServerConfigs().length > 0;
}
