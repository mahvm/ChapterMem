export interface McpServerConfig {
  id: string;
  name?: string;
  transport: 'streamable-http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  prefix?: string;
  allowlist?: string[];
  timeoutMs?: number;
}

function numberOr(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadMcpServerConfigs(raw = process.env.CHAPTERMEM_MCP_SERVERS): McpServerConfig[] {
  if (!raw?.trim()) return [];

  try {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const configs: McpServerConfig[] = [];

    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const transport = row.transport === 'stdio' ? 'stdio' : 'streamable-http';
      const id = String(row.id ?? '').trim();
      if (!id) continue;

      if (transport === 'streamable-http') {
        const url = String(row.url ?? '').trim();
        if (!url) continue;
        configs.push({
          id,
          name: typeof row.name === 'string' ? row.name : id,
          transport,
          url,
          prefix: typeof row.prefix === 'string' && row.prefix ? row.prefix : `${id}_`,
          allowlist: Array.isArray(row.allowlist)
            ? row.allowlist.map((name) => String(name)).filter(Boolean)
            : undefined,
          timeoutMs: numberOr(row.timeoutMs, 30000),
          headers:
            row.headers && typeof row.headers === 'object'
              ? Object.fromEntries(
                  Object.entries(row.headers as Record<string, unknown>).map(([key, value]) => [
                    key,
                    String(value),
                  ]),
                )
              : undefined,
        });
        continue;
      }

      const command = String(row.command ?? '').trim();
      if (!command) continue;
      configs.push({
        id,
        name: typeof row.name === 'string' ? row.name : id,
        transport,
        command,
        args: Array.isArray(row.args) ? row.args.map((arg) => String(arg)) : [],
        env:
          row.env && typeof row.env === 'object'
            ? Object.fromEntries(
                Object.entries(row.env as Record<string, unknown>).map(([key, value]) => [
                  key,
                  String(value),
                ]),
              )
            : undefined,
        prefix: typeof row.prefix === 'string' && row.prefix ? row.prefix : `${id}_`,
        allowlist: Array.isArray(row.allowlist)
          ? row.allowlist.map((name) => String(name)).filter(Boolean)
          : undefined,
        timeoutMs: numberOr(row.timeoutMs, 30000),
      });
    }

    return configs;
  } catch {
    return [];
  }
}
