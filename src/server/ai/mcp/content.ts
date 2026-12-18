export interface ProjectedMcpContent {
  content: string;
  details: Record<string, unknown>;
  isError: boolean;
  hasStructuredContent: boolean;
}

function stableJson(value: unknown): string | null {
  try {
    return JSON.stringify(value, (_key, item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        return Object.fromEntries(
          Object.entries(item as Record<string, unknown>)
            .filter(([key]) => key !== '_meta')
            .sort(([a], [b]) => a.localeCompare(b)),
        );
      }
      return item;
    }, 2);
  } catch {
    return null;
  }
}

function textBlock(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return stableJson(value) ?? String(value);
}

export function projectMcpContent(result: unknown): ProjectedMcpContent {
  const row = (result && typeof result === 'object' ? result : {}) as {
    content?: unknown;
    structuredContent?: unknown;
    isError?: boolean;
  };
  const blocks = Array.isArray(row.content) ? row.content : [];
  const parts: string[] = [];
  const details: Record<string, unknown> = {};
  const structured = row.structuredContent;
  const hasStructuredContent = structured !== undefined && structured !== null;
  const structuredText = hasStructuredContent ? stableJson(structured) : null;

  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') {
      parts.push(textBlock(raw));
      continue;
    }
    const block = raw as Record<string, unknown>;
    const type = String(block.type ?? '');

    if (type === 'text') {
      parts.push(textBlock(block.text));
      continue;
    }
    if (type === 'image') {
      details.image = details.image ?? [];
      (details.image as unknown[]).push({
        data: String(block.data ?? ''),
        mimeType: String(block.mimeType ?? 'image/png'),
      });
      parts.push(`[图片 ${String(block.mimeType ?? 'image/png')}：内容已保留在 details.image]`);
      continue;
    }
    if (type === 'audio') {
      details.audio = details.audio ?? [];
      (details.audio as unknown[]).push({
        data: String(block.data ?? ''),
        mimeType: String(block.mimeType ?? 'audio/mpeg'),
      });
      parts.push(`[音频 ${String(block.mimeType ?? 'audio/mpeg')}：内容已保留在 details.audio]`);
      continue;
    }
    if (type === 'resource_link') {
      parts.push(
        `[资源链接] ${String(block.title ?? block.name ?? block.uri ?? '未命名资源')}：${String(block.uri ?? '')}`.trim(),
      );
      continue;
    }
    if (type === 'resource') {
      const resource = block.resource && typeof block.resource === 'object'
        ? (block.resource as Record<string, unknown>)
        : {};
      const uri = String(resource.uri ?? '');
      const text = typeof resource.text === 'string' ? resource.text : stableJson(resource) ?? '';
      parts.push(`[资源] ${uri}${text ? `\n${text}` : ''}`.trim());
      continue;
    }

    parts.push(stableJson(block) ?? String(block));
  }

  if (structuredText) {
    const isMirror = parts.some(
      (part) => part.trim() === structuredText.trim(),
    );
    if (!isMirror) parts.push(`structuredContent:\n${structuredText}`);
    details.structuredContent = structured;
  }

  const content = parts.filter(Boolean).join('\n\n');
  const isError = row.isError === true;
  if (isError) details.status = 'error';

  return {
    content,
    details,
    isError,
    hasStructuredContent,
  };
}
