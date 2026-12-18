export interface ModelCallMeta {
  jobId: string;
  turnId: string;
  phase: 'think' | 'finalize';
  callId: string;
  inputId: string;
  outputId: string;
}

export interface ModelMessageEnvelope {
  messageId: string;
  seq: number;
  requestId: string;
  direction: 'parent-to-model' | 'model-to-parent';
  at: number;
}
