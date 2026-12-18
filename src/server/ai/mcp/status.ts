import { getMcpCatalog } from './client.ts';
import { parseMcpServerConfigs } from './config.ts';

export interface McpStatus {
  configured: number;
  servers: {
    id: string;
    name: string;
    transport: string;
    ok: boolean;
    tools: number;
    resources: number;
    prompts: number;
    stale: boolean;
    error?: string;
  }[];
  diagnostics: {
    id: string;
    ok: boolean;
    message: string;
  }[];
}

export async function getMcpStatus(raw = process.env.CHAPTERMEM_MCP_SERVERS): Promise<McpStatus> {
  const parsed = parseMcpServerConfigs(raw);
  const servers: McpStatus['servers'] = [];

  for (const config of parsed.configs) {
    try {
      const catalog = await getMcpCatalog(config);
      servers.push({
        id: config.id,
        name: config.name ?? config.id,
        transport: config.transport,
        ok: true,
        tools: catalog.tools.length,
        resources: catalog.resources.length,
        prompts: catalog.prompts.length,
        stale: catalog.stale,
      });
    } catch (error) {
      servers.push({
        id: config.id,
        name: config.name ?? config.id,
        transport: config.transport,
        ok: false,
        tools: 0,
        resources: 0,
        prompts: 0,
        stale: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    configured: parsed.configs.length,
    servers,
    diagnostics: parsed.diagnostics,
  };
}
