import type { AgentEnvelope, ThreadAgentRegistration } from '../agent-address.ts';

export interface ModelCallMeta {
  jobId: string;
  generation: string;
  processId: string;
  turnId: string;
  phase: 'think' | 'reflect' | 'finalize';
  threadId: string;
  agentId: string;
  role: string;
  callId: string;
  inputId: string;
  outputId: string;
}

export type ModelMessageEnvelope = AgentEnvelope;

export type ModelThreadRegistration = ThreadAgentRegistration;
