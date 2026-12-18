export type ToolCapability =
  | 'read'
  | 'network-read'
  | 'mcp-read'
  | 'write'
  | 'network-write'
  | 'mcp-write';

export interface DiscussionToolPolicy {
  allowlist: string[];
  allowedCapabilities?: ToolCapability[];
  maxRounds: number;
  maxCalls: number;
  repeatNoteAt: number;
  repeatStopAt: number;
  finalizationAttempts: number;
  webTimeoutMs: number;
}

export const DEFAULT_DISCUSSION_TOOL_POLICY: DiscussionToolPolicy = {
  allowlist: [],
  allowedCapabilities: ['read', 'network-read', 'mcp-read'],
  maxRounds: 8,
  maxCalls: 20,
  repeatNoteAt: 3,
  repeatStopAt: 5,
  finalizationAttempts: 2,
  webTimeoutMs: 30000,
};

export interface DiscussionEvidence {
  id: string;
  kind: 'web' | 'file' | 'fetch' | 'history' | 'mcp';
  title: string;
  ref: string;
  snippet: string;
  toolCallId: string;
}
