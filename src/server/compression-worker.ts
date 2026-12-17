import { streamChat } from './ai/client.ts';
import type { AiSettings } from './ai/settings.ts';
import { buildCompressionPrompt } from './ai/prompts.ts';
import { formatCompressionText } from './compression-format.ts';

type RunMessage = {
  type: 'run';
  jobId: string;
  generation: string;
  bookId: string;
  idx: number;
  body: string;
  originalChars: number;
  ratioMax: number;
  ratioMin: number;
  settings: AiSettings;
  systemPrompt: string;
  agentId: string;
  agentName: string;
  maxCorrections?: number;
};

type AbortMessage = {
  type: 'abort';
  jobId: string;
  generation: string;
};

type IncomingMessage = RunMessage | AbortMessage;

const controllers = new Map<string, AbortController>();

function send(message: Record<string, unknown>): void {
  if (process.send) process.send(message);
}

function countChars(text: string): number {
  return text.replace(/\s/g, '').length;
}

async function run(message: RunMessage): Promise<void> {
  const controller = new AbortController();
  controllers.set(message.generation, controller);

  if (!message.body.trim()) {
    send({
      type: 'error',
      jobId: message.jobId,
      generation: message.generation,
      message: '章节不存在或没有正文',
    });
    return;
  }

  const maxChars = Math.max(1, Math.floor(message.originalChars * message.ratioMax));
  const minChars = Math.min(
    Math.floor(message.originalChars * message.ratioMin),
    Math.max(0, maxChars - 1),
  );

  const prompt = buildCompressionPrompt({
    text: message.body,
    maxChars,
    minChars,
  });

  const agentTurn = { role: 'system' as const, content: message.systemPrompt };
  const disableThinking = !message.settings.taskThinking;
  const maxCorrections = Math.max(
    0,
    Math.min(3, Math.floor(message.maxCorrections ?? 3)),
  );

  let currentContent = '';
  let currentReasoning = '';

  const recordUsage = (
    status: 'success' | 'error' | 'cancelled',
    usage: { promptTokens?: number; completionTokens?: number } | undefined,
    startedAt: number,
    output: string,
    errorMsg?: string,
  ) => {
    const hasUsage =
      typeof usage?.promptTokens === 'number' || typeof usage?.completionTokens === 'number';
    send({
      type: 'ai_call',
      jobId: message.jobId,
      generation: message.generation,
      status,
      modelCode: message.settings.model,
      modelName: message.settings.model,
      agentId: message.agentId,
      agentName: message.agentName,
      bookId: message.bookId,
      chapterId: message.idx,
      inputTokens: usage?.promptTokens ?? 0,
      outputTokens: usage?.completionTokens ?? 0,
      hasUsage,
      durationMs: Date.now() - startedAt,
      inputPreview: prompt,
      outputPreview: output || currentReasoning,
      errorMsg,
    });
  };

  const callModel = async (
    messages: Parameters<typeof streamChat>[0]['messages'],
    attempt: number,
  ) => {
    currentContent = '';
    currentReasoning = '';
    send({
      type: 'attempt_start',
      jobId: message.jobId,
      generation: message.generation,
      attempt,
    });

    const startedAt = Date.now();
    try {
      const result = await streamChat({
        settings: message.settings,
        messages,
        signal: controller.signal,
        disableThinking,
        onReasoning: (piece) => {
          currentReasoning += piece;
          send({
            type: 'reasoning_delta',
            jobId: message.jobId,
            generation: message.generation,
            text: piece,
          });
        },
        onDelta: (piece) => {
          currentContent += piece;
          send({
            type: 'text_delta',
            jobId: message.jobId,
            generation: message.generation,
            text: piece,
          });
        },
        context: {
          scene: 'compression',
          agentId: message.agentId,
          agentName: message.agentName,
          bookId: message.bookId,
          chapterId: message.idx,
        },
        recordCalls: false,
      });

      recordUsage(
        controller.signal.aborted ? 'cancelled' : 'success',
        result.usage,
        startedAt,
        result.text || result.reasoning,
      );
      return currentContent.trim() || result.text.trim();
    } catch (error) {
      recordUsage(
        controller.signal.aborted ? 'cancelled' : 'error',
        undefined,
        startedAt,
        currentContent || currentReasoning,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  };

  try {
    let content = await callModel([agentTurn, { role: 'user', content: prompt }], 0);
    if (!content) {
      send({
        type: 'error',
        jobId: message.jobId,
        generation: message.generation,
        message: '模型返回为空，请重试',
      });
      return;
    }

    let chars = countChars(content);
    for (let round = 1; round <= maxCorrections && chars > maxChars; round += 1) {
      const over = chars - maxChars;
      const retriedRaw = await callModel(
        [
          agentTurn,
          { role: 'user', content: prompt },
          { role: 'assistant', content },
          {
            role: 'user',
            content:
              `你这次输出 ${chars} 字，超过上限 ${maxChars} 字，超出 ${over} 字。` +
              `请再删掉至少 ${over} 字，把总字数压到 ${maxChars} 字以内` +
              `（不少于 ${minChars} 字）。` +
              `优先删重复对话回合、同义反复的短句和过场交代；` +
              `保留关键画面、人物声口、关键信息与章末钩子。只返回重写后的正文。`,
          },
        ],
        round,
      );

      const retried = retriedRaw;
      if (!retried) break;
      const next = countChars(retried);
      if (next >= chars) break;
      content = retried;
      chars = next;
    }

    const formattedContent = formatCompressionText(content);

    send({
      type: 'done',
      jobId: message.jobId,
      generation: message.generation,
      result: {
        content: formattedContent,
        chars,
        limit: maxChars,
        overLimit: chars > maxChars,
        model: message.settings.model,
        thinking: message.settings.taskThinking,
        agentId: message.agentId,
        agentName: message.agentName,
        originalChars: message.originalChars,
        ratioMax: message.ratioMax,
        ratioMin: message.ratioMin,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) {
      send({
        type: 'stopped',
        jobId: message.jobId,
        generation: message.generation,
        content: currentContent,
      });
      return;
    }

    send({
      type: 'error',
      jobId: message.jobId,
      generation: message.generation,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    controllers.delete(message.generation);
  }
}

process.on('message', (raw: unknown) => {
  const message = raw as IncomingMessage;
  if (!message || typeof message !== 'object') return;

  if (message.type === 'run') {
    void run(message);
    return;
  }

  if (message.type === 'abort') {
    const controller = controllers.get(message.generation);
    if (controller) controller.abort();
  }
});
