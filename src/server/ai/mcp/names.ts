const TOOL_NAME_SEPARATOR = '__';
const MAX_TOOL_NAME_LENGTH = 64;
const MAX_PREFIX_LENGTH = 30;

export function sanitizeToolFragment(value: string): string {
  const cleaned = value
    .normalize('NFKD')
    .replace(/[^\w-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[-_]+|[-_]+$/gu, '')
    .toLowerCase();
  return cleaned || 'tool';
}

export function buildSafeToolName(
  serverName: string,
  remoteName: string,
  used: Set<string>,
  prefix?: string,
): string {
  const server = sanitizeToolFragment(serverName).slice(0, MAX_PREFIX_LENGTH);
  const remote = sanitizeToolFragment(remoteName).slice(0, MAX_TOOL_NAME_LENGTH - server.length - 2);
  const base = prefix
    ? `${sanitizeToolFragment(prefix).replace(/-$/u, '')}_${remote}`
    : `${server}${TOOL_NAME_SEPARATOR}${remote}`;

  let candidate = base.slice(0, MAX_TOOL_NAME_LENGTH);
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tail = `-${suffix}`;
    candidate = `${base.slice(0, MAX_TOOL_NAME_LENGTH - tail.length)}${tail}`;
    suffix += 1;
  }

  used.add(candidate.toLowerCase());
  return candidate;
}

export function wildcardMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  if (!pattern.includes('*')) return pattern === value;

  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}
