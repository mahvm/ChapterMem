export interface ActorAddress {
  processId: string;
  threadId: string;
  agentId: string;
  role: string;
}

export interface AgentEnvelope {
  messageId: string;
  seq: number;
  generation: string;
  jobId: string;
  runId?: string;
  turnId?: string;
  requestId?: string;
  parentMessageId?: string;
  kind: string;
  direction: 'main-to-thread' | 'thread-to-main' | 'thread-to-thread' | 'process-to-main';
  source: ActorAddress;
  target?: ActorAddress;
  at: number;
}

export interface ThreadAgentRegistration {
  processId: string;
  threadId: string;
  agentId: string;
  role: string;
  accepts: string[];
  emits: string[];
  generation: string;
  jobId: string;
}

export function mainActor(processId: string, jobId: string): ActorAddress {
  return {
    processId,
    threadId: `${processId}:main`,
    agentId: `${jobId}:worker-main`,
    role: 'worker-main',
  };
}

export function modelActor(processId: string, threadSeq = 1): ActorAddress {
  return {
    processId,
    threadId: `${processId}:T${String(threadSeq).padStart(4, '0')}`,
    agentId: 'model',
    role: 'model',
  };
}
