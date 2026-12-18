export type McpTransport = 'streamable-http' | 'sse' | 'stdio';

export interface McpToolFilterConfig {
  include?: string[];
  exclude?: string[];
}

export type McpToolCapability = 'read' | 'write' | 'auto';

export interface McpServerConfig {
  id: string;
  name?: string;
  transport: McpTransport;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  prefix?: string;
  /** 旧字段，等价于 toolFilter.include */
  allowlist?: string[];
  toolFilter?: McpToolFilterConfig;
  /** 远程工具能力声明；未声明时按 name 猜测，保守视为 mcp-read。 */
  capabilities?: Record<string, McpToolCapability>;
  defaultCapability?: McpToolCapability;
  connectionTimeoutMs: number;
  requestTimeoutMs: number;
  catalogTtlMs: number;
}

export interface McpConfigDiagnostic {
  id: string;
  ok: boolean;
  message: string;
}

export interface McpConfigParseResult {
  configs: McpServerConfig[];
  diagnostics: McpConfigDiagnostic[];
}

const DEFAULT_CONNECTION_TIMEOUT_MS = 10000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_CATALOG_TTL_MS = 10 * 60 * 1000;

function numberOr(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.map((item) => String(item).trim()).filter(Boolean);
  return list.length ? list : undefined;
}

function stringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, String(item)]),
  );
}

function normalizeTransport(value: unknown, row: Record<string, unknown>): McpTransport {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'stdio') return 'stdio';
  if (raw === 'sse') return 'sse';
  if (raw === 'streamable-http' || raw === 'streamable' || raw === 'http') return 'streamable-http';
  if (raw) return 'streamable-http';
  return row.command ? 'stdio' : 'streamable-http';
}

export function parseMcpServerConfigs(raw?: string): McpConfigParseResult {
  if (!raw?.trim()) return { configs: [], diagnostics: [] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      configs: [],
      diagnostics: [
        {
          id: 'config',
          ok: false,
          message: `MCP 配置 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  const list = Array.isArray(parsed) ? parsed : [parsed];
  const configs: McpServerConfig[] = [];
  const diagnostics: McpConfigDiagnostic[] = [];
  const seen = new Set<string>();

  for (const [index, item] of list.entries()) {
    const id = `server[${index}]`;
    if (!item || typeof item !== 'object') {
      diagnostics.push({ id, ok: false, message: 'MCP 配置必须是对象' });
      continue;
    }

    const row = item as Record<string, unknown>;
    const serverId = String(row.id ?? '').trim();
    if (!serverId) {
      diagnostics.push({ id, ok: false, message: '缺少 id' });
      continue;
    }
    if (seen.has(serverId)) {
      diagnostics.push({ id: serverId, ok: false, message: '重复的 server id' });
      continue;
    }
    seen.add(serverId);

    const transport = normalizeTransport(row.transport, row);
    if (transport === 'stdio') {
      const command = String(row.command ?? '').trim();
      if (!command) {
        diagnostics.push({ id: serverId, ok: false, message: 'stdio 缺少 command' });
        continue;
      }
      configs.push({
        id: serverId,
        name: String(row.name ?? serverId),
        transport,
        command,
        args: stringList(row.args) ?? [],
        env: stringMap(row.env),
        prefix: String(row.prefix ?? `${serverId}_`),
        allowlist: stringList(row.allowlist),
        capabilities: stringMap(row.capabilities) as Record<string, McpToolCapability> | undefined,
        defaultCapability:
          row.defaultCapability === 'read' || row.defaultCapability === 'write' || row.defaultCapability === 'auto'
            ? row.defaultCapability
            : undefined,
        toolFilter: row.toolFilter && typeof row.toolFilter === 'object'
          ? {
              include: stringList((row.toolFilter as Record<string, unknown>).include),
              exclude: stringList((row.toolFilter as Record<string, unknown>).exclude),
            }
          : undefined,
        connectionTimeoutMs: numberOr(row.connectionTimeoutMs, DEFAULT_CONNECTION_TIMEOUT_MS),
        requestTimeoutMs: numberOr(row.requestTimeoutMs ?? row.timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS),
        catalogTtlMs: numberOr(row.catalogTtlMs, DEFAULT_CATALOG_TTL_MS),
      });
      continue;
    }

    const url = String(row.url ?? '').trim();
    if (!url) {
      diagnostics.push({ id: serverId, ok: false, message: `${transport} 缺少 url` });
      continue;
    }
    if (transport === 'sse' && row.command) {
      diagnostics.push({ id: serverId, ok: false, message: 'sse 不应同时配置 command' });
      continue;
    }

    configs.push({
      id: serverId,
      name: String(row.name ?? serverId),
      transport,
      url,
      headers: stringMap(row.headers),
      prefix: String(row.prefix ?? `${serverId}_`),
      allowlist: stringList(row.allowlist),
      capabilities: stringMap(row.capabilities) as Record<string, McpToolCapability> | undefined,
      defaultCapability:
        row.defaultCapability === 'read' || row.defaultCapability === 'write' || row.defaultCapability === 'auto'
          ? row.defaultCapability
          : undefined,
      toolFilter: row.toolFilter && typeof row.toolFilter === 'object'
        ? {
            include: stringList((row.toolFilter as Record<string, unknown>).include),
            exclude: stringList((row.toolFilter as Record<string, unknown>).exclude),
          }
        : undefined,
      connectionTimeoutMs: numberOr(row.connectionTimeoutMs, DEFAULT_CONNECTION_TIMEOUT_MS),
      requestTimeoutMs: numberOr(row.requestTimeoutMs ?? row.timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS),
      catalogTtlMs: numberOr(row.catalogTtlMs, DEFAULT_CATALOG_TTL_MS),
    });
  }

  return { configs, diagnostics };
}

export function loadMcpServerConfigs(
  raw = process.env.CHAPTERMEM_MCP_SERVERS,
): McpServerConfig[] {
  const parsed = parseMcpServerConfigs(raw);
  for (const diagnostic of parsed.diagnostics) {
    console.error(`[mcp-config] ${diagnostic.id}: ${diagnostic.message}`);
  }
  return parsed.configs;
}

export function hasMcpServers(): boolean {
  return loadMcpServerConfigs().length > 0;
}
