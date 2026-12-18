import type { DiscussionEvidence, DiscussionToolPolicy } from '../discussions-shared.ts';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = Record<string, JsonValue>;

export type ToolSource = 'builtin' | 'mcp';
export type ToolCapability =
  | 'read'
  | 'network-read'
  | 'mcp-read'
  | 'write'
  | 'network-write'
  | 'mcp-write';

export const DEFAULT_ALLOWED_TOOL_CAPABILITIES: ToolCapability[] = [
  'read',
  'network-read',
  'mcp-read',
];

export type ToolStatus = 'ok' | 'empty' | 'warning' | 'error' | 'blocked' | 'skipped' | 'interrupted';
export type ToolPreExecutionErrorKind =
  | 'argument-validation'
  | 'unknown-tool'
  | 'repeat-limit'
  | 'budget-exhausted'
  | 'blocked'
  | 'aborted'
  | 'tool-execution';

export type ToolEventPhase = 'start' | 'update' | 'end';

export interface ToolCallIntent {
  index: number;
  toolCallId: string;
  name: string;
  rawArguments: Record<string, unknown>;
  args: Record<string, unknown>;
  executionMode: 'sequential' | 'parallel';
  repeatable: boolean;
  source: ToolSource;
}

export interface ToolObservation {
  index: number;
  toolCallId: string;
  name: string;
  content: string;
  details: Record<string, unknown>;
  summary: string;
  ok: boolean;
  isError: boolean;
  status: ToolStatus;
  errorKind?: ToolPreExecutionErrorKind;
  code?: string;
  executionStarted: boolean;
  terminateVote: boolean;
  warnings: string[];
  evidence: DiscussionEvidence[];
  durationMs: number;
  timestamp: number;
  source: ToolSource;
}

export interface ToolExecutionResult {
  content: string;
  summary: string;
  ok: boolean;
  status?: ToolStatus;
  evidence?: DiscussionEvidence[];
  details?: Record<string, unknown>;
  terminate?: boolean;
}

export interface ToolExecutionContext {
  signal: AbortSignal;
  toolCallId: string;
  evidence: DiscussionEvidence[];
  onUpdate?: (partial: ToolExecutionResult) => void;
}

export interface AgentTool {
  name: string;
  label: string;
  description: string;
  parameters: JsonObject;
  source: ToolSource;
  owner: string;
  toolId: string;
  capability: ToolCapability;
  execute: (input: ToolExecutionContext & { args: Record<string, unknown> }) => Promise<ToolExecutionResult>;
  prepareArguments?: (args: Record<string, unknown>) => Record<string, unknown>;
  executionMode?: 'sequential' | 'parallel';
  repeatable?: boolean;
}

export interface BeforeToolCallContext {
  tool: AgentTool;
  toolName: string;
  toolCallId: string;
  args: Record<string, unknown>;
  signal: AbortSignal;
}

export interface BeforeToolCallResult {
  block?: boolean;
  reason?: string;
  args?: Record<string, unknown>;
}

export interface AfterToolCallContext extends BeforeToolCallContext {
  result: ToolExecutionResult;
  isError: boolean;
  executionStarted: boolean;
}

export interface AfterToolCallResult {
  result?: Partial<ToolExecutionResult>;
  isError?: boolean;
  terminate?: boolean;
}

export interface ToolRuntimeHooks {
  beforeToolCall?: (
    context: BeforeToolCallContext,
  ) => BeforeToolCallResult | Promise<BeforeToolCallResult>;
  afterToolCall?: (
    context: AfterToolCallContext,
  ) => AfterToolCallResult | Promise<AfterToolCallResult>;
  afterToolOutcome?: (
    context: AfterToolCallContext,
  ) => AfterToolCallResult | Promise<AfterToolCallResult>;
}

export function makeObservation(input: {
  index: number;
  toolCallId: string;
  name: string;
  source: ToolSource;
  result: ToolExecutionResult;
  startedAt: number;
  warnings?: string[];
  errorKind?: ToolPreExecutionErrorKind;
  code?: string;
  executionStarted?: boolean;
}): ToolObservation {
  const warnings = input.warnings ?? [];
  const status: ToolStatus = input.result.status ?? (input.result.ok ? 'ok' : 'error');
  return {
    index: input.index,
    toolCallId: input.toolCallId,
    name: input.name,
    content: input.result.content,
    details: input.result.details ?? {},
    summary: input.result.summary,
    ok: input.result.ok,
    isError: !input.result.ok,
    status,
    errorKind: input.errorKind,
    code: input.code,
    executionStarted: input.executionStarted ?? true,
    terminateVote: input.result.terminate === true,
    warnings,
    evidence: input.result.evidence ?? [],
    durationMs: Date.now() - input.startedAt,
    timestamp: Date.now(),
    source: input.source,
  };
}

export function immediateObservation(input: {
  index: number;
  toolCallId: string;
  name: string;
  source: ToolSource;
  message: string;
  status: ToolStatus;
  errorKind?: ToolPreExecutionErrorKind;
  code?: string;
  startedAt?: number;
  details?: Record<string, unknown>;
}): ToolObservation {
  return makeObservation({
    index: input.index,
    toolCallId: input.toolCallId,
    name: input.name,
    source: input.source,
    startedAt: input.startedAt ?? Date.now(),
    errorKind: input.errorKind,
    code: input.code,
    executionStarted: false,
    result: {
      content: input.message,
      summary: input.status === 'ok' ? input.name : `阻断 ${input.name}`,
      ok: input.status === 'ok' || input.status === 'empty',
      status: input.status,
      details: input.details ?? {},
    },
  });
}

export function observationToTurnMessage(observation: ToolObservation): string {
  return JSON.stringify({
    ok: observation.ok,
    isError: observation.isError,
    status: observation.status,
    errorKind: observation.errorKind ?? null,
    code: observation.code ?? null,
    name: observation.name,
    source: observation.source,
    summary: observation.summary,
    content: observation.content,
    warnings: observation.warnings,
    evidence: observation.evidence.map((item) => item.id),
    details: observation.details,
    timestamp: observation.timestamp,
  });
}

export function toolObservationToEvent(observation: ToolObservation): {
  name: string;
  summary: string;
  result: string;
  ok: boolean;
  durationMs: number;
  status: ToolStatus;
  code?: string;
  toolCallId: string;
  evidence?: DiscussionEvidence[];
  details?: Record<string, unknown>;
  source: ToolSource;
  phase?: ToolEventPhase;
} {
  const eventResult = observation.warnings.length
    ? `${observation.content}\n\n${observation.warnings.join('\n')}`
    : observation.content;

  return {
    name: observation.name,
    summary: observation.summary,
    result: eventResult.slice(0, 160),
    ok: observation.ok,
    durationMs: observation.durationMs,
    status: observation.status,
    code: observation.code,
    toolCallId: observation.toolCallId,
    evidence: observation.evidence,
    details: observation.details,
    source: observation.source,
    phase: 'end',
  };
}

export type { DiscussionEvidence, DiscussionToolPolicy };
