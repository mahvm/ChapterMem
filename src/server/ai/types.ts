export interface ChatToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
  /** agent runtime 内部分配的工具调用序号，不发送给 provider。 */
  index?: number;
  callNo?: string;
}

export interface ChatToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: ChatToolCall[];
}

export interface AiUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export type StopReason = 'stop' | 'length' | 'tool_use' | 'incomplete';

export interface AssistantMessage {
  text: string;
  reasoning: string;
  usage: AiUsage;
  stopReason: StopReason;
  toolCalls: ChatToolCall[];
}

export type ChatEvent =
  | { type: 'start' }
  | { type: 'text_delta'; delta: string }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'toolcall_delta'; index: number; delta: string }
  | { type: 'toolcall_end'; index: number; toolCall: ChatToolCall }
  | { type: 'done'; message: AssistantMessage }
  | { type: 'error'; error: Error };

export type ProviderApi =
  | 'openai-completions'
  | 'anthropic-messages'
  | 'ollama-native';

export interface ModelRef {
  api: ProviderApi;
  model: string;
  baseUrl: string;
  apiKey: string | null;
  maxTokens: number | null;
  contextTokens: number;
  disableThinking: boolean;
}

export interface ChatRequest {
  messages: ChatTurn[];
  tools?: ChatToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  signal?: AbortSignal;
  onEvent?: (event: ChatEvent) => void;
}

export interface ProviderAdapter {
  api: ProviderApi;
  stream(model: ModelRef, request: ChatRequest): Promise<AssistantMessage>;
  complete?(model: ModelRef, request: ChatRequest): Promise<AssistantMessage>;
}

export interface StreamResult extends AssistantMessage {
  /** 是否因为达到输出上限而被截断 */
  truncated: boolean;
  /** 上游流没有正常结束 */
  incomplete: boolean;
}
