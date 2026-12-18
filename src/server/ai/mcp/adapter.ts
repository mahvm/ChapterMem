import type {
  AgentTool,
  JsonObject,
  ToolCapability,
  ToolExecutionResult,
  ToolSource,
} from '../tool-runtime.ts';
import {
  callMcpGetPrompt,
  callMcpReadResource,
  callMcpTool,
  getMcpCatalog,
} from './client.ts';
import { loadMcpServerConfigs, type McpServerConfig } from './config.ts';
import { buildSafeToolName, wildcardMatch } from './names.ts';
import {
  normalizeMcpToolMetadata,
  validateMcpArguments,
  validateMcpOutput,
} from './schema.ts';

function emptyObjectSchema(): JsonObject {
  return { type: 'object', properties: {}, required: [], additionalProperties: true };
}

function stringSchema(name: string): JsonObject {
  return {
    type: 'object',
    properties: { [name]: { type: 'string', minLength: 1 } },
    required: [name],
    additionalProperties: false,
  };
}

function toolAllowed(config: McpServerConfig, remoteName: string, exposedName: string): boolean {
  const include = config.toolFilter?.include ?? config.allowlist;
  if (include && include.length > 0) {
    const ok = include.some(
      (pattern) => wildcardMatch(pattern, remoteName) || wildcardMatch(pattern, exposedName),
    );
    if (!ok) return false;
  }
  const exclude = config.toolFilter?.exclude ?? [];
  return !exclude.some(
    (pattern) => wildcardMatch(pattern, remoteName) || wildcardMatch(pattern, exposedName),
  );
}

function capabilityFor(config: McpServerConfig, remoteName: string): ToolCapability {
  const declared = config.capabilities?.[remoteName] ?? config.defaultCapability ?? 'auto';
  if (declared === 'write') return 'mcp-write';
  if (declared === 'read') return 'mcp-read';
  if (declared === 'auto' && /\b(write|create|update|delete|remove|put|post|send|submit|edit|set)\b/i.test(remoteName)) {
    return 'mcp-write';
  }
  return 'mcp-read';
}

function executionDetails(config: McpServerConfig, kind: string, toolCallId: string): Record<string, unknown> {
  return {
    serverId: config.id,
    serverName: config.name ?? config.id,
    kind,
    toolCallId,
  };
}

export async function listMcpAgentTools(): Promise<AgentTool[]> {
  const configs = loadMcpServerConfigs();
  const tools: AgentTool[] = [];
  const source: ToolSource = 'mcp';

  for (const config of configs) {
    try {
      const catalog = await getMcpCatalog(config);
      const used = new Set<string>();

      for (const remote of catalog.tools) {
        const exposed = buildSafeToolName(config.id, remote.name, used, config.prefix);
        if (!toolAllowed(config, remote.name, exposed)) continue;

        const metadata = normalizeMcpToolMetadata(remote.inputSchema, remote.outputSchema);
        tools.push({
          name: exposed,
          label: `${config.name ?? config.id} · ${remote.name}`,
          description: remote.description || `MCP 工具：${remote.name}`,
          parameters: metadata.inputSchema,
          source,
          owner: config.id,
          toolId: `mcp:${config.id}:${remote.name}`,
          capability: capabilityFor(config, remote.name),
          executionMode: 'parallel',
          execute: async ({ args, signal, toolCallId }): Promise<ToolExecutionResult> => {
            const validationErrors = validateMcpArguments(metadata.inputSchema, args);
            if (validationErrors.length > 0) {
              return {
                content: `MCP 工具参数校验失败：${validationErrors.join('；')}`,
                summary: `参数错误 ${remote.name}`,
                ok: false,
                status: 'error',
                details: { ...executionDetails(config, 'tool', toolCallId), errorKind: 'argument-validation' },
              };
            }

            const result = await callMcpTool(config, remote.name, args, signal);
            if (!result.isError && metadata.outputSchema) {
              const outputErrors = validateMcpOutput(metadata.outputSchema, result.structuredContent ?? {});
              if (outputErrors.length > 0) {
                return {
                  content: `MCP 工具输出不符合 outputSchema：${outputErrors.join('；')}\n\n${result.content}`,
                  summary: `输出校验失败 ${remote.name}`,
                  ok: false,
                  status: 'error',
                  details: { ...executionDetails(config, 'tool', toolCallId), errorKind: 'output-validation' },
                };
              }
            }

            return {
              content: result.content || (result.isError ? 'MCP 工具返回错误，但没有错误文本。' : ''),
              summary: result.isError ? `MCP 错误 ${remote.name}` : `MCP ${remote.name}`,
              ok: !result.isError,
              status: result.isError ? 'error' : result.content ? 'ok' : 'empty',
              details: {
                ...executionDetails(config, 'tool', toolCallId),
                remoteName: remote.name,
                ...result.details,
              },
            };
          },
        });
      }

      if (catalog.resources.length > 0) {
        const listName = buildSafeToolName(config.id, 'resources_list', used, config.prefix);
        tools.push({
          name: listName,
          owner: config.id,
          toolId: `mcp:${config.id}:resources_list`,
          label: `${config.name ?? config.id} · 资源列表`,
          description: '列出 MCP 服务暴露的资源。',
          parameters: emptyObjectSchema(),
          source,
          capability: 'mcp-read',
          executionMode: 'parallel',
          execute: async ({ toolCallId }): Promise<ToolExecutionResult> => ({
            content: catalog.resources
              .map((item) => `- ${item.name ?? item.uri}\n  uri: ${item.uri}\n  mime: ${item.mimeType ?? ''}`)
              .join('\n'),
            summary: `MCP 资源列表（${catalog.resources.length}）`,
            ok: true,
            status: catalog.resources.length ? 'ok' : 'empty',
            details: {
              ...executionDetails(config, 'resources_list', toolCallId),
              resources: catalog.resources,
            },
          }),
        });

        const readName = buildSafeToolName(config.id, 'resources_read', used, config.prefix);
        tools.push({
          name: readName,
          owner: config.id,
          toolId: `mcp:${config.id}:resources_read`,
          label: `${config.name ?? config.id} · 读取资源`,
          description: '按 URI 读取 MCP 资源内容。',
          parameters: stringSchema('uri'),
          source,
          capability: 'mcp-read',
          executionMode: 'parallel',
          execute: async ({ args, signal, toolCallId }): Promise<ToolExecutionResult> => {
            const uri = String(args.uri ?? '').trim();
            if (!uri) {
              return { content: '缺少 uri', summary: '参数错误 resources_read', ok: false, status: 'error' };
            }
            const result = await callMcpReadResource(config, uri, signal);
            return {
              content: result.content,
              summary: `MCP 资源 ${uri}`,
              ok: true,
              status: result.content ? 'ok' : 'empty',
              details: { ...executionDetails(config, 'resources_read', toolCallId), ...result.details },
            };
          },
        });
      }

      if (catalog.prompts.length > 0) {
        const listName = buildSafeToolName(config.id, 'prompts_list', used, config.prefix);
        tools.push({
          name: listName,
          owner: config.id,
          toolId: `mcp:${config.id}:prompts_list`,
          label: `${config.name ?? config.id} · 提示词列表`,
          description: '列出 MCP 服务暴露的提示词模板。',
          parameters: emptyObjectSchema(),
          source,
          capability: 'mcp-read',
          executionMode: 'parallel',
          execute: async ({ toolCallId }): Promise<ToolExecutionResult> => ({
            content: catalog.prompts
              .map((item) => `- ${item.name}${item.description ? `：${item.description}` : ''}`)
              .join('\n'),
            summary: `MCP 提示词列表（${catalog.prompts.length}）`,
            ok: true,
            status: catalog.prompts.length ? 'ok' : 'empty',
            details: {
              ...executionDetails(config, 'prompts_list', toolCallId),
              prompts: catalog.prompts,
            },
          }),
        });

        const getName = buildSafeToolName(config.id, 'prompts_get', used, config.prefix);
        tools.push({
          name: getName,
          owner: config.id,
          toolId: `mcp:${config.id}:prompts_get`,
          label: `${config.name ?? config.id} · 获取提示词`,
          description: '按名称获取 MCP 提示词模板内容。',
          parameters: stringSchema('name'),
          source,
          capability: 'mcp-read',
          executionMode: 'parallel',
          execute: async ({ args, signal, toolCallId }): Promise<ToolExecutionResult> => {
            const name = String(args.name ?? '').trim();
            if (!name) {
              return { content: '缺少 name', summary: '参数错误 prompts_get', ok: false, status: 'error' };
            }
            const result = await callMcpGetPrompt(config, name, args, signal);
            return {
              content: result.content,
              summary: `MCP 提示词 ${name}`,
              ok: true,
              status: result.content ? 'ok' : 'empty',
              details: { ...executionDetails(config, 'prompts_get', toolCallId), ...result.details },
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
