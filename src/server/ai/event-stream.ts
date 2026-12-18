import type { AssistantMessage, ChatEvent } from './types.ts';

export class AssistantMessageEventStream {
  private readonly listeners = new Set<(event: ChatEvent) => void>();
  private resolveResult!: (message: AssistantMessage) => void;
  private rejectResult!: (error: Error) => void;
  private done = false;

  readonly result: Promise<AssistantMessage>;

  constructor() {
    this.result = new Promise<AssistantMessage>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
  }

  on(listener: (event: ChatEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  push(event: ChatEvent): void {
    for (const listener of this.listeners) listener(event);

    if (event.type === 'done') {
      this.done = true;
      this.resolveResult(event.message);
    } else if (event.type === 'error') {
      this.done = true;
      this.rejectResult(event.error);
    }
  }

  finish(message: AssistantMessage): void {
    if (this.done) return;
    this.push({ type: 'done', message });
  }

  fail(error: Error): void {
    if (this.done) return;
    this.push({ type: 'error', error });
  }
}
